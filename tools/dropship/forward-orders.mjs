#!/usr/bin/env node
/**
 * Barks & Goods - prepare (and optionally send) CJ orders for paid Shopify orders.
 *
 * BACKUP PATH ONLY. Your Shopify store is already connected to the CJ Dropshipping app,
 * which pulls paid orders into CJ by itself. Use this script when an order did not reach CJ,
 * or if you ever disconnect the app. Sending an order here AND through the app ships it twice.
 *
 *   node tools/dropship/forward-orders.mjs                    DRY RUN (default): read paid, unfulfilled
 *                                                             orders and write CJ payloads to work/orders/
 *   node tools/dropship/forward-orders.mjs --order 1001       just one order
 *   node tools/dropship/forward-orders.mjs --since 2026-12-01
 *   node tools/dropship/forward-orders.mjs --order 1001 --submit
 *        Creates the order in CJ with payType 3 = "create only". CJ does NOT charge anything;
 *        you still review and pay for it in your CJ dashboard (My CJ > Orders).
 *
 * Options: --logistic "USPS+"  force a CJ shipping method   --from US|CN  ship-from warehouse
 *          --limit 10          max orders                   --prefix BNG-  CJ order number prefix
 *
 * Needs in .env: SHOPIFY_ADMIN_TOKEN (or SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET) with read_orders.
 * CJ_API_KEY is optional for a dry run (used for read-only shipping quotes) and required for --submit.
 * Shopify is only read. Prepared files contain customer addresses: they stay in the gitignored work/ folder.
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { ROOT, WORK } from "./lib/paths.mjs";
import { loadDotEnv } from "./lib/env.mjs";
import { CjClient } from "./lib/cj.mjs";
import { ShopifyAdmin, hasShopifyCredentials } from "./lib/shopify-admin.mjs";
import { buildCjOrderPayload, redactPayload, cheapestOption } from "./lib/core.mjs";

loadDotEnv(ROOT);

export const PAID_ORDERS_QUERY = `query PaidOrders($q: String!, $after: String) {
  orders(first: 25, after: $after, query: $q, sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id legacyResourceId name email phone createdAt tags
      displayFinancialStatus displayFulfillmentStatus cancelledAt
      totalPriceSet { shopMoney { amount currencyCode } }
      shippingAddress { name firstName lastName company address1 address2 city province provinceCode zip country countryCodeV2 phone }
      shippingLine { title }
      lineItems(first: 50) {
        nodes { id name title variantTitle quantity currentQuantity requiresShipping sku
          variant { id legacyResourceId sku } product { id legacyResourceId } }
      }
    }
  }
}`;

const ORDERS_DIR = path.join(WORK, "orders");
const LEDGER = path.join(WORK, "forwarded.json");
const SKU_MAP = path.join(WORK, "sku-map.json");
const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : d);

export function buildSearch({ order, since }) {
  const parts = ["financial_status:paid", "fulfillment_status:unfulfilled", "status:open"];
  if (order) parts.push("name:#" + String(order).replace(/^#/, ""));
  if (since) parts.push("created_at:>=" + since);
  return parts.join(" ");
}

async function main() {
  const { values: o } = parseArgs({ options: {
    order: { type: "string" }, since: { type: "string" }, submit: { type: "boolean", default: false }, "dry-run": { type: "boolean", default: false },
    logistic: { type: "string" }, from: { type: "string" }, limit: { type: "string", default: "25" }, prefix: { type: "string", default: "BNG-" },
    help: { type: "boolean", short: "h" },
  } });
  if (o.help) { console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("*/")[0]); return; }
  const submit = o.submit && !o["dry-run"];
  if (o.submit && o["dry-run"]) console.log("Both --submit and --dry-run given: staying in dry-run mode.");
  if (!hasShopifyCredentials()) { console.error("Missing Shopify credentials. Put SHOPIFY_ADMIN_TOKEN (or SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET) in .env (see .env.example)."); process.exit(2); }
  if (submit && !process.env.CJ_API_KEY) { console.error("--submit needs CJ_API_KEY in .env."); process.exit(2); }

  const shop = new ShopifyAdmin();
  const cj = process.env.CJ_API_KEY ? new CjClient({ apiKey: process.env.CJ_API_KEY }) : null;
  const skuMap = readJson(SKU_MAP, {});
  const ledger = readJson(LEDGER, {});
  const limit = Number(o.limit);

  const orders = [];
  let after = null;
  do {
    const d = await shop.query(PAID_ORDERS_QUERY, { q: buildSearch(o), after });
    orders.push(...d.orders.nodes);
    after = d.orders.pageInfo.hasNextPage ? d.orders.pageInfo.endCursor : null;
  } while (after && orders.length < limit);
  const todo = orders.filter((x) => !x.cancelledAt).slice(0, limit);
  console.log((submit ? "SUBMIT" : "DRY RUN") + ": " + todo.length + " paid, unfulfilled order(s) found.\n");
  fs.mkdirSync(ORDERS_DIR, { recursive: true });

  let ready = 0, sent = 0;
  for (const order of todo) {
    let from = o.from || "US";
    let logistic = o.logistic || "";
    const first = buildCjOrderPayload(order, { skuMap, orderPrefix: o.prefix });
    if (cj && first.cjLines.length && (!o.from || !o.logistic)) {
      // Read-only lookups: which warehouse has stock, and the cheapest shipping method.
      try {
        const lines = [];
        for (const l of first.cjLines) {
          const det = await cj.productDetail({ variantSku: l.cj.sku });
          const v = (det.variants || []).find((x) => (x.variantSku || "").toUpperCase() === (l.cj.sku || "").toUpperCase()) || (det.variants || [])[0];
          if (v) lines.push({ vid: v.vid, quantity: l.quantity, us: (v.inventories || []).some((i) => i.countryCode === "US" && i.totalInventory >= l.quantity) });
        }
        if (!o.from) from = lines.length && lines.every((l) => l.us) ? "US" : "CN";
        if (!o.logistic && lines.length) {
          const best = cheapestOption(await cj.freight({ from, to: order.shippingAddress?.countryCodeV2 || "US", zip: order.shippingAddress?.zip, products: lines.map(({ vid, quantity }) => ({ vid, quantity })) }));
          if (best) logistic = best.method;
        }
      } catch (e) { console.warn("  CJ lookup failed for " + order.name + ": " + e.message); }
    }
    const { payload, cjLines, otherLines, problems } = buildCjOrderPayload(order, { skuMap, logisticName: logistic, fromCountryCode: from, orderPrefix: o.prefix });
    const file = path.join(ORDERS_DIR, payload.orderNumber + ".json");
    fs.writeFileSync(file, JSON.stringify({ shopifyOrder: order.name, preparedAt: new Date().toISOString(), problems, otherLines, payload }, null, 2));
    console.log(order.name + "  ->  CJ order " + payload.orderNumber + "  (" + cjLines.length + " CJ item(s), ship from " + from + ", method " + (logistic || "?") + ")");
    console.log("   " + JSON.stringify(redactPayload(payload).products));
    problems.forEach((p) => console.log("   ! " + p));
    const blocking = problems.filter((p) => !p.includes("not CJ products"));
    if (blocking.length) continue;
    ready++;
    if (!submit) continue;

    // --- submit path: three duplicate checks before creating anything ---
    if (ledger[payload.orderNumber]) { console.log("   = already sent on " + ledger[payload.orderNumber].sentAt + ", skipping."); continue; }
    if ((order.tags || []).some((t) => /cj|forwarded/i.test(t))) { console.log("   = order is tagged as already handled in Shopify, skipping."); continue; }
    const existing = (await cj.findOrder(payload.orderNumber)) || (await cj.findOrder(order.name)) || (await cj.findOrder(String(order.name).replace(/^#/, "")));
    if (existing) { console.log("   = CJ already has this order (" + (existing.orderId || "found") + "), skipping."); continue; }
    const res = await cj.createOrder(payload);
    ledger[payload.orderNumber] = { shopifyOrder: order.name, cjOrderId: res && res.orderId, sentAt: new Date().toISOString() };
    fs.writeFileSync(LEDGER, JSON.stringify(ledger, null, 2));
    sent++;
    console.log("   + created in CJ as order " + (res && res.orderId) + " (not paid). Review and pay it in My CJ > Orders.");
  }
  console.log("\n" + ready + " order(s) ready" + (submit ? ", " + sent + " created in CJ." : ". Payloads saved in tools/dropship/work/orders/. Nothing was sent. Add --submit to create them in CJ."));
}

import { fileURLToPath } from "node:url";
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error("Error: " + e.message); process.exit(1); });
}
