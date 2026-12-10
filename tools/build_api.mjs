#!/usr/bin/env node
/**
 * Barks & Goods - read-only JSON API builder (for Jarvis and other AI assistants).
 *
 * Reads the catalog snapshot (js/products-data.js) and the store settings
 * (js/shopify-config.js) and writes plain JSON files that any host can serve:
 *
 *   api/products.json   every buyable product (price, stock, image, links)
 *   api/pending.json    "coming soon" items approved from CJ but NOT yet in Shopify (not buyable)
 *   api/index.json      list of endpoints, so an assistant can discover everything
 *
 * Run it after every catalog refresh:   node tools/build_api.mjs
 * Check without writing (used by tests): node tools/build_api.mjs --check
 *
 * No secrets are used or written. Nothing is sent to Shopify.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SITE_URL = process.env.SITE_URL || "https://barksandgoods.com";
const CART_REF = "jarvis";

/** Run a browser-style "window.X = ..." file and return window. */
function loadWindowFile(file) {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
  return sandbox.window;
}

export function loadInputs(root = ROOT) {
  const catalog = loadWindowFile(path.join(root, "js", "products-data.js")).BNG_CATALOG;
  const config = loadWindowFile(path.join(root, "js", "shopify-config.js")).BNG_CONFIG;
  const pendingFile = path.join(root, "data", "pending-listings.json");
  const pending = fs.existsSync(pendingFile) ? JSON.parse(fs.readFileSync(pendingFile, "utf8")) : { items: [] };
  return { catalog, config, pending };
}

export function cartUrl(storeDomain, variantId, qty = 1) {
  return "https://" + storeDomain + "/cart/" + encodeURIComponent(variantId) + ":" + qty + "?ref=" + CART_REF;
}

const money = (v) => (v == null ? null : Math.round(Number(v) * 100) / 100);

export function buildApi({ catalog, config, pending }) {
  const store = config.storeDomain;
  const hidden = new Set([...(catalog.hiddenHandles || []), ...(config.hiddenHandles || [])]);
  const catName = Object.fromEntries((catalog.categories || []).map((c) => [c.id, c.name]));

  const products = catalog.products
    .filter((p) => !hidden.has(p.handle))
    .map((p) => {
      const variants = p.variants.map((v) => ({
        id: v.id,
        title: v.title,
        options: v.options || [],
        price: money(v.price),
        compareAtPrice: money(v.compareAt),
        available: !!v.available,
        cartUrl: cartUrl(store, v.id),
      }));
      const buyable = variants.filter((v) => v.available);
      const lead = buyable[0] || variants[0];
      const prices = variants.map((v) => v.price);
      return {
        id: p.id,
        handle: p.handle,
        title: p.title,
        category: p.category,
        categoryName: catName[p.category] || null,
        price: lead.price,
        priceMin: Math.min(...prices),
        priceMax: Math.max(...prices),
        compareAtPrice: lead.compareAtPrice,
        currency: catalog.currency || "USD",
        available: buyable.length > 0,
        shipsFromUS: !!p.usWarehouse,
        image: (p.images && p.images[0]) || null,
        summary: p.excerpt || "",
        productUrl: "https://" + store + "/products/" + encodeURIComponent(p.handle),
        cartUrl: lead.cartUrl,
        variants,
      };
    });

  const generatedAt = catalog.generatedAt;
  const productsDoc = {
    generatedAt,
    currency: catalog.currency || "USD",
    count: products.length,
    freeShippingThreshold: config.freeShippingThreshold ?? null,
    notes: "Read-only snapshot. Prices and stock are as of generatedAt; Shopify checkout shows the final price. " +
      "cartUrl opens a Shopify cart with 1 of that item; change ':1' to another quantity, or join several as 'VARIANT:QTY,VARIANT:QTY'.",
    products,
  };

  const pendingDoc = {
    generatedAt,
    notes: "Approved new products that are NOT listed in Shopify yet. They cannot be bought. Do not offer them as available.",
    count: (pending.items || []).length,
    items: (pending.items || []).map((i) => ({
      id: i.id, title: i.title, category: i.category || null, image: i.image || null,
      plannedPrice: money(i.plannedPrice), status: "pending_shopify_listing", buyable: false,
    })),
  };

  const indexDoc = {
    name: "Barks & Goods public API",
    description: "Read-only JSON for AI assistants (such as Jarvis). Dog beds, harnesses, crates, treats and more, sold through Shopify checkout.",
    version: 1,
    generatedAt,
    site: SITE_URL,
    checkoutDomain: store,
    docs: SITE_URL + "/api/README.md",
    endpoints: [
      { path: "/api/products.json", method: "GET", auth: "none", description: "All buyable products with price, compare-at price, stock, image, product URL and a ready-made cart URL." },
      { path: "/api/pending.json", method: "GET", auth: "none", description: "Coming-soon items that are not buyable yet." },
      { path: "/api/index.json", method: "GET", auth: "none", description: "This list." },
      { path: "/api/order-status", method: "POST", auth: "Bearer JARVIS_API_KEY", description: "Order status by order number and email. Returns payment, fulfillment and tracking status only.",
        body: { orderNumber: "1001", email: "customer@example.com" } },
    ],
    cartLinkFormat: "https://" + store + "/cart/{variantId}:{quantity}[,{variantId}:{quantity}...]",
  };
  return { products: productsDoc, pending: pendingDoc, index: indexDoc };
}

const stringify = (o) => JSON.stringify(o, null, 2) + "\n";

export function writeApi(root = ROOT, { check = false } = {}) {
  const docs = buildApi(loadInputs(root));
  const outDir = path.join(root, "api");
  const stale = [];
  for (const [name, doc] of Object.entries(docs)) {
    const file = path.join(outDir, name + ".json");
    const text = stringify(doc);
    const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") : null; // ignore Windows line endings
    if (current !== text) {
      stale.push(name + ".json");
      if (!check) { fs.mkdirSync(outDir, { recursive: true }); fs.writeFileSync(file, text); }
    }
  }
  return { docs, stale };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes("--check");
  const { docs, stale } = writeApi(ROOT, { check });
  if (check) {
    if (stale.length) { console.error("Out of date: " + stale.join(", ") + ". Run: node tools/build_api.mjs"); process.exit(1); }
    console.log("api/ is up to date.");
  } else {
    console.log("Wrote api/ - " + docs.products.count + " products, " + docs.pending.count + " pending" + (stale.length ? " (updated " + stale.join(", ") + ")" : " (no changes)"));
  }
}
