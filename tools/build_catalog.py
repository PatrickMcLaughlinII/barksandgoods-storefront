#!/usr/bin/env python3
"""
Barks & Goods - catalog builder.

Turns real Shopify product data into js/products-data.js (a plain JS file, so the
storefront works even when index.html is opened straight from disk).

Two input formats are supported:
  1. Public storefront feed (default):  python tools/build_catalog.py
     -> downloads https://hgbdzb-sn.myshopify.com/products.json (all pages)
  2. Saved file:  python tools/build_catalog.py --from-file products.json
     (either a saved /products.json response, or an Admin GraphQL export)

Only the Python standard library is used. Nothing is ever written to Shopify.
"""
from __future__ import annotations

import argparse
import datetime as dt
import html
import json
import re
import sys
import urllib.request
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "js" / "products-data.js"
STORE = "https://hgbdzb-sn.myshopify.com"

# ---------------------------------------------------------------- categories
# First matching rule wins. Each rule: (category id, regex on "title | type | tags").
CATEGORY_RULES = [
    ("hidden", r"kids toy storage|twin size floor bed|mouse trap"),
    ("treats", r"treat|sardine|probiotic|oat pies"),
    ("grooming", r"groom|bath tub|bathing|comb\b|brush|nail clip|wipe|dental|deshedding|laundry pod"),
    ("crates", r"crate|kennel|cage|playpen|play pen|\bgate\b|dog house|shelter|pet tent"),
    ("travel", r"car seat|car pet|car accessor|seat belt|for cars|bike trailer|stroller|carrier|ramp|stairs|steps|water bottle"),
    ("feeding", r"feeder|bowl|placemat|feeding"),
    ("apparel", r"sweater|hoodie|shirt|jacket|clothes|clothing|shoes|bandana|bowtie|\bhat\b"),
    ("walk", r"harness|leash|collar|muzzle|waste|poop|pooper"),
    ("beds", r"\bbeds?\b|sofa|\bcot\b|nest|\bmats?\b|\bpad\b|blanket|heating"),
    ("toys", r"toy|rope ball|chew"),
]
CATEGORIES = {
    "beds": {"name": "Beds & Comfort", "blurb": "Plush beds, cooling pads and cozy nests for deep, happy naps."},
    "walk": {"name": "Harnesses, Leashes & Collars", "blurb": "Everyday walk gear, from handmade rope leashes to no-pull harnesses."},
    "crates": {"name": "Crates, Kennels & Gates", "blurb": "Furniture-style crates, playpens and outdoor kennels."},
    "travel": {"name": "Travel, Ramps & Stairs", "blurb": "Car seats, carriers, trailers and easy-access ramps."},
    "grooming": {"name": "Grooming & Care", "blurb": "Brushes, clippers, grooming tables and bath tubs."},
    "treats": {"name": "Treats & Chews", "blurb": "Made-in-USA soft and crunchy treats, plus bulk packs."},
    "apparel": {"name": "Apparel & Accessories", "blurb": "Sweaters, hoodies, bandanas and shoes with personality."},
    "feeding": {"name": "Feeding & Bowls", "blurb": "Gravity feeders, tilted bowls and mess-proof mats."},
    "toys": {"name": "Toys & Enrichment", "blurb": "Rope toys built for tugging, chewing and fetch."},
}


def categorize(title: str, ptype: str, tags: list[str]) -> str:
    hay = f"{title} | {ptype} | {' '.join(tags)}".lower()
    for cat, pattern in CATEGORY_RULES:
        if re.search(pattern, hay):
            return cat
    return "more"


# ----------------------------------------------------------- HTML sanitizer
ALLOWED = {"p", "ul", "ol", "li", "strong", "b", "em", "i", "br", "h3", "h4", "h5",
           "table", "thead", "tbody", "tr", "td", "th"}
VOID = {"br"}
DROP_CONTENT = {"script", "style", "iframe", "object", "noscript", "svg"}


class Sanitizer(HTMLParser):
    """Allow-list sanitizer: keeps simple formatting tags, strips every attribute,
    images, scripts and styles. Output is safe to inject with innerHTML."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.out: list[str] = []
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in DROP_CONTENT:
            self.skip += 1
        elif not self.skip and tag in ALLOWED:
            t = {"b": "strong", "i": "em", "h3": "h4", "h5": "h4"}.get(tag, tag)
            self.out.append(f"<{t}>")

    def handle_endtag(self, tag):
        if tag in DROP_CONTENT:
            self.skip = max(0, self.skip - 1)
        elif not self.skip and tag in ALLOWED and tag not in VOID:
            t = {"b": "strong", "i": "em", "h3": "h4", "h5": "h4"}.get(tag, tag)
            self.out.append(f"</{t}>")

    def handle_data(self, data):
        if not self.skip:
            self.out.append(html.escape(data, quote=False))


def clean_html(raw: str) -> str:
    s = Sanitizer()
    s.feed(raw or "")
    s.close()
    out = "".join(s.out)
    out = re.sub(r"<(p|li|h4|strong|em)>\s*</\1>", "", out)  # empty tags
    out = re.sub(r"(<br>\s*){2,}", "<br>", out)
    out = re.sub(r"\s+", " ", out).strip()
    return out


def plain_text(raw: str) -> str:
    txt = re.sub(r"<(script|style)\b.*?</\1>", " ", raw or "", flags=re.I | re.S)
    txt = re.sub(r"<[^>]+>", " ", txt)
    return re.sub(r"\s+", " ", html.unescape(txt)).strip()


def excerpt(text: str, n: int = 180) -> str:
    text = re.sub(r"^(product specifications:|basic information)\s*", "", text, flags=re.I)
    return text if len(text) <= n else text[: n].rsplit(" ", 1)[0] + "…"


def tidy_title(t: str) -> str:
    t = re.sub(r"\s+", " ", t).strip()
    if t.isupper():  # "ROPE LEASH - DOE" -> "Rope Leash - Doe"
        t = re.sub(r"[A-Z]+", lambda m: m.group(0).capitalize(), t)
        t = re.sub(r"\b(And|Of|The|For|With)\b", lambda m: m.group(0).lower(), t)
        t = re.sub(r"\s+-\s*|\s*-\s+", " - ", t)
    return t


def money(v) -> float | None:
    if v in (None, "", "0", "0.00"):
        return None
    return round(float(v), 2)


# ------------------------------------------------------------------ loaders
def from_admin(nodes: list[dict]) -> list[dict]:
    """Admin GraphQL export (products { nodes { ... } })."""
    out = []
    for p in nodes:
        images = [m["image"]["url"] for m in p["media"]["nodes"] if m and m.get("image")]
        variants = []
        for v in p["variants"]["nodes"]:
            vimg = None
            if v.get("media") and v["media"]["nodes"] and v["media"]["nodes"][0].get("image"):
                vimg = v["media"]["nodes"][0]["image"]["url"]
            variants.append({
                "id": int(v["legacyResourceId"]),
                "title": v["title"],
                "price": money(v["price"]) or 0.0,
                "compareAt": money(v.get("compareAtPrice")),
                "available": bool(v.get("availableForSale", True)),
                "options": [o["value"] for o in v["selectedOptions"]],
                "image": vimg,
            })
        out.append({
            "id": int(p["legacyResourceId"]),
            "handle": p["handle"],
            "title": p["title"],
            "type": p.get("productType") or "",
            "tags": p.get("tags") or [],
            "createdAt": p.get("createdAt"),
            "html": p.get("descriptionHtml") or "",
            "options": [o["name"] for o in p.get("options", [])],
            "images": images,
            "variants": variants,
        })
    return out


def from_products_json(products: list[dict]) -> list[dict]:
    """Public /products.json feed."""
    out = []
    for p in products:
        tags = p.get("tags") or []
        if isinstance(tags, str):
            tags = [t.strip() for t in tags.split(",") if t.strip()]
        variants = []
        for v in p.get("variants", []):
            opts = [v.get(k) for k in ("option1", "option2", "option3") if v.get(k)]
            fi = v.get("featured_image") or {}
            variants.append({
                "id": int(v["id"]),
                "title": v.get("title", "Default Title"),
                "price": money(v.get("price")) or 0.0,
                "compareAt": money(v.get("compare_at_price")),
                "available": bool(v.get("available", True)),
                "options": opts,
                "image": fi.get("src"),
            })
        out.append({
            "id": int(p["id"]),
            "handle": p["handle"],
            "title": p["title"],
            "type": p.get("product_type") or "",
            "tags": tags,
            "createdAt": p.get("created_at"),
            "html": p.get("body_html") or "",
            "options": [o["name"] for o in p.get("options", [])],
            "images": [i["src"] for i in p.get("images", [])],
            "variants": variants,
        })
    return out


def download_products_json() -> list[dict]:
    items, page = [], 1
    while True:
        url = f"{STORE}/products.json?limit=250&page={page}"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 BarksAndGoodsCatalogBuilder"})
        with urllib.request.urlopen(req, timeout=30) as r:
            body = r.read().decode("utf-8")
        try:
            batch = json.loads(body)["products"]
        except (ValueError, KeyError):
            sys.exit(f"Could not read {url} (the store may be showing a bot check). "
                     "Open it in your browser, save the page as products.json, then run:\n"
                     "  python tools/build_catalog.py --from-file products.json")
        if not batch:
            return items
        items += batch
        page += 1


def load_file(path: Path) -> list[dict]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(data, dict) and "products" in data:
        return from_products_json(data["products"])
    pages = data if isinstance(data, list) else [data]
    nodes = []
    for pg in pages:
        nodes += pg["data"]["products"]["nodes"]
    return from_admin(nodes)


# ------------------------------------------------------------------- build
def build(raw: list[dict]) -> dict:
    products, hidden = [], []
    for p in raw:
        if not p["variants"] or not p["images"]:
            continue
        cat = categorize(p["title"], p["type"], p["tags"])
        if cat == "hidden":
            hidden.append(p["handle"])
            continue
        options = [o for o in p["options"] if o != "Title"]
        has_options = not (len(p["variants"]) == 1 and p["variants"][0]["title"] == "Default Title")
        text = plain_text(p["html"])
        products.append({
            "id": p["id"],
            "handle": p["handle"],
            "title": tidy_title(p["title"]),
            "category": cat,
            "type": p["type"],
            "usWarehouse": any(t.lower() == "cj us warehouse" for t in p["tags"]) or "us warehouse" in text.lower(),
            "createdAt": p["createdAt"],
            "excerpt": excerpt(text),
            "descriptionHtml": clean_html(p["html"]),
            "options": options if has_options else [],
            "images": p["images"][:8],
            "variants": [{**v, "options": v["options"] if has_options else []} for v in p["variants"]],
        })
    used = {p["category"] for p in products}
    cats = [{"id": k, **v, "count": sum(1 for p in products if p["category"] == k)}
            for k, v in CATEGORIES.items() if k in used]
    if "more" in used:
        cats.append({"id": "more", "name": "More Goods", "blurb": "Everything else for dog life.",
                     "count": sum(1 for p in products if p["category"] == "more")})
    return {
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "source": STORE,
        "currency": "USD",
        "categories": cats,
        "hiddenHandles": hidden,
        "products": products,
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--from-file", type=Path, help="Saved products.json or Admin GraphQL export")
    args = ap.parse_args()
    raw = load_file(args.from_file) if args.from_file else from_products_json(download_products_json())
    catalog = build(raw)
    js = ("/* AUTO-GENERATED by tools/build_catalog.py from real Barks & Goods Shopify data.\n"
          "   Do not edit by hand - re-run the script to refresh. */\n"
          "window.BNG_CATALOG = " + json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + ";\n")
    OUT.write_text(js, encoding="utf-8")
    print(f"Wrote {OUT} - {len(catalog['products'])} products, "
          f"{sum(len(p['variants']) for p in catalog['products'])} variants, "
          f"{len(catalog['categories'])} categories, {len(catalog['hiddenHandles'])} hidden (non-dog) items.")


if __name__ == "__main__":
    main()
