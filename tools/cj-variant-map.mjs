#!/usr/bin/env node
/**
 * Manage data/cj-variant-map.json: which CJ product variant ships for each site variant.
 * The checkout can only send an item to CJ when its row has a "vid" (CJ variant id) or "sku" (CJ variant SKU).
 *
 *   node tools/cj-variant-map.mjs                      add any new site variants as empty rows, then show how many are filled
 *   node tools/cj-variant-map.mjs missing              list the variants that still have no CJ id
 *   node tools/cj-variant-map.mjs set <variantId> <vid>   fill in one CJ variant id
 *   node tools/cj-variant-map.mjs sku <variantId> <sku>   or fill in a CJ variant SKU (looks like CJ...)
 *
 * After any change it rebuilds functions/lib/catalog-data.js for you.
 * Where to find a CJ variant id or SKU: CJ dashboard > My CJ > Products (or the product page in CJ,
 * "Variants" table). The Shopify CJ app also puts the CJ SKU on each Shopify variant (Shopify admin >
 * Products > the product > the variant's SKU field). Read it there; don't change anything in Shopify.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAP = path.join(ROOT, "data", "cj-variant-map.json");
const HELP = "Fill in vid (CJ variant id) or sku (CJ variant SKU) for each site variant. Then run: node tools/build_server_catalog.mjs";

export function mergeMap(products, existing) {
  const variants = { ...((existing && existing.variants) || {}) };
  let added = 0;
  for (const p of products.products) for (const v of p.variants) {
    const id = String(v.id);
    if (!variants[id]) { variants[id] = { product: p.title + (v.title && v.title !== "Default Title" ? " / " + v.title : ""), vid: "", sku: "" }; added++; }
  }
  return { doc: { _help: HELP, variants }, added };
}

const counts = (doc) => { const all = Object.values(doc.variants); return { total: all.length, mapped: all.filter((m) => m.vid || m.sku).length }; };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, id, val] = process.argv.slice(2);
  const products = JSON.parse(fs.readFileSync(path.join(ROOT, "api", "products.json"), "utf8"));
  const existing = fs.existsSync(MAP) ? JSON.parse(fs.readFileSync(MAP, "utf8")) : null;
  const { doc, added } = mergeMap(products, existing);
  if (cmd === "missing") {
    for (const [k, m] of Object.entries(doc.variants)) if (!m.vid && !m.sku) console.log(k + "  " + m.product);
  } else if (cmd === "set" || cmd === "sku") {
    if (!id || !val || !doc.variants[id]) { console.error("Usage: node tools/cj-variant-map.mjs " + cmd + " <siteVariantId> <value>  (variant id must exist in api/products.json)"); process.exit(1); }
    doc.variants[id][cmd === "set" ? "vid" : "sku"] = val.trim();
    console.log("Saved " + (cmd === "set" ? "vid" : "sku") + " for " + doc.variants[id].product);
  }
  fs.writeFileSync(MAP, JSON.stringify(doc, null, 2) + "\n");
  const c = counts(doc);
  console.log("data/cj-variant-map.json: " + c.mapped + " of " + c.total + " site variants have a CJ id" + (added ? " (" + added + " new rows added)" : "") + ".");
  execFileSync(process.execPath, [path.join(ROOT, "tools", "build_server_catalog.mjs")], { stdio: "inherit" });
}
