import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildApi, loadInputs, writeApi } from "../tools/build_api.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("api/ files are in sync with the catalog (run: node tools/build_api.mjs)", () => {
  const { stale } = writeApi(ROOT, { check: true });
  assert.deepEqual(stale, []);
});

test("products.json has the fields Jarvis needs and valid links", () => {
  const inputs = loadInputs(ROOT);
  const { products, index } = buildApi(inputs);
  assert.equal(products.count, products.products.length);
  assert.ok(products.count > 0);
  const store = inputs.config.storeDomain;
  for (const p of products.products) {
    for (const k of ["id", "title", "price", "compareAtPrice", "available", "image", "productUrl", "cartUrl"]) assert.ok(k in p, p.handle + " missing " + k);
    assert.equal(typeof p.price, "number");
    assert.ok(p.productUrl.startsWith("https://" + store + "/products/"));
    assert.match(p.cartUrl, new RegExp("^https://" + store.replace(/\./g, "\\.") + "/cart/\\d+:1\\?ref=jarvis$"));
    if (p.available) assert.ok(p.variants.find((v) => v.cartUrl === p.cartUrl).available, "lead variant must be in stock");
  }
  assert.ok(index.endpoints.some((e) => e.path === "/api/order-status"));
});

test("hidden products never appear", () => {
  const inputs = loadInputs(ROOT);
  inputs.config = { ...inputs.config, hiddenHandles: [inputs.catalog.products[0].handle] };
  const { products } = buildApi(inputs);
  assert.ok(!products.products.some((p) => p.handle === inputs.catalog.products[0].handle));
  for (const h of inputs.catalog.hiddenHandles) assert.ok(!products.products.some((p) => p.handle === h));
});

test("pending items are never buyable and carry no cost data", () => {
  const inputs = loadInputs(ROOT);
  inputs.pending = { items: [{ id: "pending-abc", title: "Test bed", image: null, plannedPrice: 39.99, cost: 9, pid: "SECRET" }] };
  const { pending, products } = buildApi(inputs);
  assert.equal(pending.items[0].buyable, false);
  assert.ok(!("cartUrl" in pending.items[0]));
  assert.ok(!JSON.stringify(pending).includes("SECRET"));
  assert.ok(!products.products.some((p) => p.title === "Test bed"));
});

test("static docs exist", () => {
  for (const f of ["llms.txt", "api/README.md", "_headers", "_routes.json", ".env.example"]) assert.ok(fs.existsSync(path.join(ROOT, f)), f);
  const routes = JSON.parse(fs.readFileSync(path.join(ROOT, "_routes.json"), "utf8"));
  // Functions run only for these paths; the read-only JSON API stays plain static files.
  assert.ok(routes.include.includes("/api/order-status"));
  assert.ok(routes.include.includes("/api/orders"));
  assert.ok(!routes.include.some((r) => r === "/api/*" || r === "/*"), "static API files must not go through Functions");
});
