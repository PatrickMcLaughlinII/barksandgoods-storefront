import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { suggestPrice, parsePrice, cheapestOption, buildCandidate, candidatesToCsv, parseCsv, toPendingPublic, buildCjOrderPayload, redactPayload } from "../tools/dropship/lib/core.mjs";
import { parseDotEnv } from "../tools/dropship/lib/env.mjs";
import { CjClient } from "../tools/dropship/lib/cj.mjs";
import { ShopifyAdmin } from "../tools/dropship/lib/shopify-admin.mjs";
import { buildSearch } from "../tools/dropship/forward-orders.mjs";

test("parsePrice", () => {
  assert.equal(parsePrice("9.50"), 9.5);
  assert.equal(parsePrice("3.20-7.80"), 3.2);
  assert.equal(parsePrice(""), null);
});

test("suggestPrice covers cost, shipping, fees and minimum profit", () => {
  const p = suggestPrice(10, 5);
  assert.equal(p.landedCost, 15);
  assert.ok(String(p.suggestedPrice).endsWith(".99"));
  assert.ok(p.suggestedPrice >= 30 - 0.01);
  assert.ok(p.estProfit >= 8);
  const cheap = suggestPrice(1, 1);
  assert.ok(cheap.estProfit >= 8, "min profit kicks in for cheap items");
});

test("cheapestOption picks the lowest valid price", () => {
  const o = cheapestOption([{ logisticName: "A", logisticPrice: 9, logisticAging: "3-5" }, { logisticName: "B", logisticPrice: 4.71, logisticAging: "2-5" }, { logisticName: "C", logisticPrice: 1, error: "x" }]);
  assert.deepEqual(o, { method: "B", price: 4.71, days: "2-5" });
  assert.equal(cheapestOption([]), null);
});

test("buildCandidate uses variant costs, US stock and the freight quote", () => {
  const c = buildCandidate({
    row: { id: "PID1", nameEn: "Dog Harness", sku: "CJX1", bigImage: "https://img", sellPrice: "12.00-15.00" },
    detail: { variants: [
      { vid: "V1", variantSku: "CJX1-S", variantSellPrice: 11.5, inventories: [{ countryCode: "US", totalInventory: 20 }] },
      { vid: "V2", variantSku: "CJX1-L", variantSellPrice: 13, inventories: [{ countryCode: "CN", totalInventory: 900 }] }] },
    freight: [{ logisticName: "USPS+", logisticPrice: 4.71, logisticAging: "2-5" }],
    keyword: "dog harness",
  });
  assert.equal(c.cost, 11.5);
  assert.equal(c.shipFrom, "US");
  assert.equal(c.usStock, 20);
  assert.equal(c.landedCost, 16.21);
  assert.equal(c.approved, false);
  assert.ok(c.suggestedPrice > c.landedCost);
});

test("CSV round trip and formula-injection guard", () => {
  const c = buildCandidate({ row: { id: "P,1", nameEn: '=HYPERLINK("x") "quoted"' }, detail: { variants: [] }, freight: null });
  c.approved = true;
  const rows = parseCsv(candidatesToCsv([c]));
  assert.equal(rows[0].pid, "P,1");
  assert.equal(rows[0].approved, "yes");
  assert.ok(rows[0].title.startsWith("'="));
});

test("public pending entry has no cost or supplier id", () => {
  const p = toPendingPublic({ pid: "SECRET-PID", title: "Bed", cost: 5, suggestedPrice: 29.99, productSku: "CJSECRET" });
  assert.equal(p.status, "pending_shopify_listing");
  assert.equal(p.plannedPrice, 29.99);
  const s = JSON.stringify(p);
  assert.ok(!s.includes("SECRET") && !s.includes('"cost"'));
});

const ORDER = {
  id: "gid://shopify/Order/1", name: "#1001", phone: null, tags: [],
  shippingAddress: { name: "Pat Smith", address1: "100 Main St", address2: "", city: "Crockett", province: "Texas", provinceCode: "TX", zip: "75835", country: "United States", countryCodeV2: "US", phone: "9365550100" },
  lineItems: { nodes: [
    { id: "gid://shopify/LineItem/11", name: "Harness - S", quantity: 2, currentQuantity: 2, requiresShipping: true, sku: "CJCC128569902BY", variant: { legacyResourceId: "501", sku: "CJCC128569902BY" } },
    { id: "gid://shopify/LineItem/12", name: "Rope leash", quantity: 1, currentQuantity: 1, requiresShipping: true, sku: "ROPE-1", variant: { legacyResourceId: "502", sku: "ROPE-1" } },
    { id: "gid://shopify/LineItem/13", name: "Refunded thing", quantity: 1, currentQuantity: 0, requiresShipping: true, sku: "CJAAA", variant: { legacyResourceId: "503", sku: "CJAAA" } },
  ] },
};

test("CJ order payload: CJ lines only, address mapped, create-only payType", () => {
  const { payload, cjLines, otherLines, problems } = buildCjOrderPayload(ORDER, { logisticName: "USPS+", fromCountryCode: "US" });
  assert.equal(payload.orderNumber, "BNG-1001");
  assert.equal(payload.payType, 3);
  assert.deepEqual(payload.products, [{ quantity: 2, storeLineItemId: "11", sku: "CJCC128569902BY" }]);
  assert.equal(cjLines.length, 1);
  assert.equal(otherLines.length, 1);
  assert.equal(payload.shippingProvince, "Texas");
  assert.equal(payload.shippingCountryCode, "US");
  assert.ok(!("email" in payload), "customer email is not sent to CJ");
  assert.equal(problems.length, 1, problems.join("; "));
});

test("sku-map override and missing shipping method are reported", () => {
  const { payload, problems } = buildCjOrderPayload(ORDER, { skuMap: { "502": { vid: "VID-ROPE", sku: "CJROPE" } } });
  assert.equal(payload.products.length, 2);
  assert.equal(payload.products[1].vid, "VID-ROPE");
  assert.ok(problems.some((p) => p.includes("No shipping method")));
});

test("redactPayload hides personal details for screen output", () => {
  const { payload } = buildCjOrderPayload(ORDER, { logisticName: "X" });
  const r = redactPayload(payload);
  assert.ok(!JSON.stringify(r).includes("100 Main St"));
  assert.ok(!JSON.stringify(r).includes("Pat Smith"));
});

test("order search string defaults to paid + unfulfilled", () => {
  assert.equal(buildSearch({}), "financial_status:paid fulfillment_status:unfulfilled status:open");
  assert.match(buildSearch({ order: "#1001", since: "2026-12-01" }), /name:#1001 created_at:>=2026-12-01$/);
});

test(".env parser", () => {
  const v = parseDotEnv("# c\nCJ_API_KEY=abc # note\nexport X=\"q r\"\nBAD LINE\n");
  assert.deepEqual(v, { CJ_API_KEY: "abc", X: "q r" });
});

test("CJ client: token caching, auth header, and refusing auto-pay orders", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cj-"));
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.includes("getAccessToken")) return new Response(JSON.stringify({ code: 200, result: true, data: { accessToken: "AT", accessTokenExpiryDate: new Date(Date.now() + 100 * 86400000).toISOString() } }));
    return new Response(JSON.stringify({ code: 200, result: true, data: { totalRecords: 1, content: [{ productList: [{ id: "P1", nameEn: "Dog bed" }] }] } }));
  };
  const cj = new CjClient({ apiKey: "CJ123@api@abcdef", fetchImpl, minIntervalMs: 0, tokenFile: path.join(dir, "t.json") });
  const r = await cj.searchProducts({ keyword: "dog bed" });
  assert.equal(r.products[0].id, "P1");
  assert.equal(calls[1].init.headers["CJ-Access-Token"], "AT");
  assert.match(calls[1].url, /listV2\?keyWord=dog\+bed/);
  const cj2 = new CjClient({ apiKey: "CJ123@api@abcdef", fetchImpl, minIntervalMs: 0, tokenFile: path.join(dir, "t.json") });
  await cj2.searchProducts({ keyword: "x" });
  assert.equal(calls.filter((c) => c.url.includes("getAccessToken")).length, 1, "token reused from cache file");
  assert.throws(() => cj2.createOrder({ payType: 2 }), /payType must be 3/);
});

test("Shopify helper refuses mutations", async () => {
  const s = new ShopifyAdmin({ env: { SHOPIFY_ADMIN_TOKEN: "x" }, fetchImpl: async () => { throw new Error("should not be called"); } });
  await assert.rejects(s.query("mutation { productCreate(product:{title:\"x\"}) { product { id } } }"), /read-only/);
});
