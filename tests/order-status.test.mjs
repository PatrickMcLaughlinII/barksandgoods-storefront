// Run all tests:  node --test "tests/*.test.mjs"
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { handleOrderStatus, onRequest, _resetTokenCache, normalizeOrderNumber, normalizeEmail } from "../functions/api/order-status.js";

const KEY = "test-key-0123456789abcdef";
const ENV = { JARVIS_API_KEY: KEY, SHOPIFY_ADMIN_TOKEN: "shpat_test", SHOPIFY_STORE_DOMAIN: "example.myshopify.com" };

const ORDER = {
  name: "#1001", email: "Pat@Example.com", createdAt: "2026-12-01T10:00:00Z", cancelledAt: null,
  displayFinancialStatus: "PAID", displayFulfillmentStatus: "FULFILLED",
  // Fields Shopify might return that must never be passed on:
  shippingAddress: { address1: "1 Secret St" }, phone: "555-0100",
  fulfillments: [{ status: "SUCCESS", displayStatus: "IN_TRANSIT", updatedAt: "2026-12-03T00:00:00Z", estimatedDeliveryAt: null, deliveredAt: null,
    trackingInfo: [{ company: "USPS", number: "9400100000000000000000", url: "https://tools.usps.com/go/TrackConfirmAction?tLabels=9400100000000000000000" }] }],
};

function mockFetch(nodes = [ORDER], { status = 200, errors } = {}) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/admin/oauth/access_token")) return new Response(JSON.stringify({ access_token: "tok_cc", expires_in: 86399 }), { status: 200 });
    return new Response(JSON.stringify(errors ? { errors } : { data: { orders: { nodes } } }), { status });
  };
  fn.calls = calls;
  return fn;
}

const post = (body, key = KEY) => new Request("https://site.test/api/order-status", {
  method: "POST", headers: { "Content-Type": "application/json", ...(key ? { Authorization: "Bearer " + key } : {}) }, body: JSON.stringify(body),
});

beforeEach(() => _resetTokenCache());

test("rejects requests without the Jarvis key", async () => {
  const f = mockFetch();
  const r = await handleOrderStatus(post({ orderNumber: "1001", email: "pat@example.com" }, null), ENV, f);
  assert.equal(r.status, 401);
  assert.equal(f.calls.length, 0, "Shopify must not be called");
});

test("rejects a wrong key", async () => {
  const r = await handleOrderStatus(post({ orderNumber: "1001", email: "pat@example.com" }, "nope"), ENV, mockFetch());
  assert.equal(r.status, 401);
});

test("503 when the server has no JARVIS_API_KEY", async () => {
  const r = await handleOrderStatus(post({ orderNumber: "1001", email: "pat@example.com" }), { SHOPIFY_ADMIN_TOKEN: "x" }, mockFetch());
  assert.equal(r.status, 503);
});

test("400 on missing or bad input", async () => {
  for (const body of [{}, { orderNumber: "1001" }, { orderNumber: "1001", email: "not-an-email" }, { orderNumber: "10 01; drop", email: "a@b.co" }]) {
    const r = await handleOrderStatus(post(body), ENV, mockFetch());
    assert.equal(r.status, 400, JSON.stringify(body));
  }
});

test("returns only status fields for a matching order", async () => {
  const f = mockFetch();
  const r = await handleOrderStatus(post({ orderNumber: "#1001", email: " pat@example.COM " }), ENV, f);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const body = await r.json();
  assert.deepEqual(Object.keys(body).sort(), ["cancelled", "financialStatus", "fulfillmentStatus", "orderNumber", "placedAt", "shipments"]);
  assert.equal(body.financialStatus, "PAID");
  assert.equal(body.shipments[0].tracking[0].carrier, "USPS");
  const text = JSON.stringify(body);
  for (const secret of ["Secret St", "555-0100", "Pat@Example.com", "pat@example.com"]) assert.ok(!text.includes(secret), "leaked " + secret);
  // The Shopify call used the token header and the right search.
  const call = f.calls[0];
  assert.equal(call.url, "https://example.myshopify.com/admin/api/2026-10/graphql.json");
  assert.equal(call.init.headers["X-Shopify-Access-Token"], "shpat_test");
  assert.equal(JSON.parse(call.init.body).variables.q, "name:#1001");
});

test("wrong email and unknown order give the same 404", async () => {
  const a = await handleOrderStatus(post({ orderNumber: "1001", email: "someone@else.com" }), ENV, mockFetch());
  const b = await handleOrderStatus(post({ orderNumber: "9999", email: "pat@example.com" }), ENV, mockFetch([]));
  assert.equal(a.status, 404); assert.equal(b.status, 404);
  assert.deepEqual(await a.json(), await b.json());
});

test("does not match a different order whose number merely contains the digits", async () => {
  const r = await handleOrderStatus(post({ orderNumber: "100", email: "pat@example.com" }), ENV, mockFetch());
  assert.equal(r.status, 404);
});

test("GET with query parameters works too", async () => {
  const req = new Request("https://site.test/api/order-status?orderNumber=1001&email=pat%40example.com", { headers: { Authorization: "Bearer " + KEY } });
  const r = await handleOrderStatus(req, ENV, mockFetch());
  assert.equal(r.status, 200);
});

test("CORS preflight", async () => {
  const r = await handleOrderStatus(new Request("https://site.test/api/order-status", { method: "OPTIONS" }), ENV, mockFetch());
  assert.equal(r.status, 204);
  assert.match(r.headers.get("access-control-allow-headers"), /Authorization/);
});

test("Shopify failure becomes a clean 502 without details", async () => {
  const r = await handleOrderStatus(post({ orderNumber: "1001", email: "pat@example.com" }), ENV, mockFetch([], { status: 500 }));
  assert.equal(r.status, 502);
  const r2 = await handleOrderStatus(post({ orderNumber: "1001", email: "pat@example.com" }), ENV, mockFetch([], { errors: [{ message: "Access denied for orders field" }] }));
  assert.equal(r2.status, 502);
  assert.ok(!JSON.stringify(await r2.json()).includes("Access denied"));
});

test("client-credentials flow fetches a token once and reuses it", async () => {
  const env = { JARVIS_API_KEY: KEY, SHOPIFY_CLIENT_ID: "cid", SHOPIFY_CLIENT_SECRET: "csecret" };
  const f = mockFetch();
  for (let i = 0; i < 2; i++) assert.equal((await handleOrderStatus(post({ orderNumber: "1001", email: "pat@example.com" }), env, f)).status, 200);
  const tokenCalls = f.calls.filter((c) => c.url.endsWith("/admin/oauth/access_token"));
  assert.equal(tokenCalls.length, 1);
  assert.match(tokenCalls[0].init.body, /grant_type=client_credentials/);
  assert.equal(f.calls.at(-1).init.headers["X-Shopify-Access-Token"], "tok_cc");
});

test("Cloudflare onRequest entry point wires env through", async () => {
  const r = await onRequest({ request: post({ orderNumber: "1001", email: "pat@example.com" }, null), env: ENV });
  assert.equal(r.status, 401);
});

test("input normalizers", () => {
  assert.equal(normalizeOrderNumber("#1001"), "1001");
  assert.equal(normalizeOrderNumber("BG-1001"), "BG-1001");
  assert.equal(normalizeOrderNumber("1001 OR 1"), null);
  assert.equal(normalizeEmail(" A@B.CO "), "a@b.co");
  assert.equal(normalizeEmail("nope"), null);
});
