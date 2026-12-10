// Custom checkout tests. Run all tests:  node --test "tests/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeD1, makeCtx } from "./helpers/d1.mjs";
import { verifyStripeSignature, buildSessionParams, formEncode } from "../functions/lib/stripe.js";
import { priceCart, SHIPPING } from "../functions/lib/pricing.js";
import { VARIANTS, CJ_MAP } from "../functions/lib/catalog-data.js";
import { buildPayLink, paymentInstructions, enabledMethods, cleanHandle, MANUAL_LINK_METHODS } from "../functions/lib/payments.js";
import { handleCreateOrder, handleConfirmation, handleStripeWebhook, lookupPublicStatus, handleCheckoutConfig } from "../functions/lib/orders.js";
import { handleAdmin } from "../functions/api/admin/[[path]].js";
import { handleSyncTracking } from "../functions/api/sync-tracking.js";
import { handleOrderStatus } from "../functions/api/order-status.js";
import { buildCjPayload, sendOrderToCj, CjClient } from "../functions/lib/cj.js";
import { buildAlert, notifyOrder, enabledChannels, signWebhookBody } from "../functions/lib/notify.js";
import { csvCell, ordersToCsv } from "../functions/lib/csv.js";
import { hmacSha256Hex } from "../functions/lib/http.js";
import { isPrivatePath } from "../functions/_middleware.js";

const ADMIN = "admin-token-0123456789abcdef";
// Two real, in-stock variants from the catalog.
const AVAILABLE = Object.entries(VARIANTS).filter(([, v]) => v[4] === 1);
const [V1, V1D] = AVAILABLE[0];
const [V2, V2D] = AVAILABLE[1];
const SOLD_OUT = Object.entries(VARIANTS).find(([, v]) => v[4] === 0);

const CUSTOMER = { email: "Pat@Example.com", name: "Pat Tester", phone: "(512) 555-0100", address1: "1 Main St", address2: "", city: "Austin", state: "TX", zip: "78701", country: "US" };
const baseEnv = (extra = {}) => ({ DB: makeD1(), ADMIN_TOKEN: ADMIN, SITE_URL: "https://shop.test", ...extra });
const orderReq = (body) => new Request("https://shop.test/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const orderBody = (method, extra = {}) => ({ items: [{ variantId: V1, quantity: 2, price: V1D[3] / 100 }, { variantId: V2, quantity: 1 }], customer: CUSTOMER, shippingMethod: "standard", paymentMethod: method, ...extra });
const adminReq = (path, method = "GET", token = ADMIN) => new Request("https://shop.test/api/admin/" + path, { method, headers: token ? { Authorization: "Bearer " + token } : {} });
const noFetch = async () => { throw new Error("network should not be called"); };

async function place(env, method, extra) {
  const ctx = makeCtx();
  const res = await handleCreateOrder(orderReq(orderBody(method, extra)), env, ctx, { fetchImpl: noFetch });
  await ctx.settle();
  return { res, data: await res.json() };
}

/* ---------------- Stripe signature ---------------- */
test("Stripe signature: valid, wrong secret, tampered body, old timestamp, multiple v1", async () => {
  const secret = "whsec_test_secret";
  const body = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
  const t = 1_800_000_000;
  const sig = await hmacSha256Hex(secret, t + "." + body);
  assert.deepEqual(await verifyStripeSignature(body, "t=" + t + ",v1=" + sig, secret, { nowSec: t + 10 }), { ok: true });
  assert.equal((await verifyStripeSignature(body, "t=" + t + ",v1=" + sig, "whsec_other", { nowSec: t })).ok, false);
  assert.equal((await verifyStripeSignature(body + " ", "t=" + t + ",v1=" + sig, secret, { nowSec: t })).reason, "signature_mismatch");
  assert.equal((await verifyStripeSignature(body, "t=" + t + ",v1=" + sig, secret, { nowSec: t + 301 })).reason, "timestamp_out_of_range");
  assert.equal((await verifyStripeSignature(body, "t=" + t + ",v1=deadbeef,v1=" + sig, secret, { nowSec: t })).ok, true);
  assert.equal((await verifyStripeSignature(body, "", secret)).ok, false);
  assert.equal((await verifyStripeSignature(body, "garbage", secret)).reason, "bad_header");
});

test("Stripe session params: cards only, metadata, return URLs, form encoding", () => {
  const p = buildSessionParams({ order: { id: 7, orderNumber: "BG-10007", accessToken: "a".repeat(48), email: "x@y.co", shippingCents: 800, shippingMethod: "standard" },
    lines: [{ title: "Leash", variantTitle: "Red", unitPriceCents: 1999, quantity: 2 }], baseUrl: "https://shop.test" });
  assert.deepEqual(p.payment_method_types, ["card"]);
  assert.equal(p.metadata.order_id, "7");
  assert.match(p.success_url, /^https:\/\/shop\.test\/thank-you\.html\?order=BG-10007&t=a{48}$/);
  assert.match(p.cancel_url, /checkout\.html/);
  const f = formEncode(p);
  assert.equal(f.get("line_items[0][price_data][unit_amount]"), "1999");
  assert.equal(f.get("line_items[1][price_data][unit_amount]"), "800"); // shipping line
  assert.equal(f.get("payment_method_types[0]"), "card");
  assert.equal(f.get("payment_method_types[1]"), null);
});

/* ---------------- server pricing ---------------- */
test("server recomputes prices and rejects a tampered price", () => {
  const ok = priceCart([{ variantId: V1, quantity: 2 }, { variantId: V2, quantity: 1 }], "standard");
  assert.equal(ok.ok, true);
  assert.equal(ok.subtotalCents, V1D[3] * 2 + V2D[3]);
  assert.equal(ok.shippingCents, ok.subtotalCents >= SHIPPING.freeThresholdCents ? 0 : SHIPPING.standardCents);
  const tampered = priceCart([{ variantId: V1, quantity: 1, price: 0.01 }]);
  assert.equal(tampered.ok, false);
  assert.equal(tampered.error, "price_mismatch");
  assert.equal(priceCart([{ variantId: V1, quantity: 1, price: V1D[3] / 100 }]).ok, true);
  assert.equal(priceCart([{ variantId: "999", quantity: 1 }]).error, "unknown_item");
  assert.equal(priceCart([{ variantId: V1, quantity: 0 }]).error, "bad_quantity");
  assert.equal(priceCart([{ variantId: V1, quantity: 1.5 }]).error, "bad_quantity");
  assert.equal(priceCart([]).error, "empty_cart");
  if (SOLD_OUT) assert.equal(priceCart([{ variantId: SOLD_OUT[0], quantity: 1 }]).error, "sold_out");
  assert.equal(priceCart([{ variantId: V1, quantity: 1 }], "express").shippingCents, SHIPPING.expressCents);
});

test("POST /api/orders: tampered price gets 409 and creates no order", async () => {
  const env = baseEnv();
  const res = await handleCreateOrder(orderReq(orderBody("bank", { items: [{ variantId: V1, quantity: 1, price: 0.5 }] })), env, makeCtx(), { fetchImpl: noFetch });
  assert.equal(res.status, 409);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM orders").first()).n, 0);
});

test("POST /api/orders: validation errors", async () => {
  const env = baseEnv();
  const bad = async (body) => (await handleCreateOrder(orderReq(body), env, makeCtx(), { fetchImpl: noFetch })).status;
  assert.equal(await bad(orderBody("bitcoin")), 400);
  assert.equal(await bad(orderBody("bank", { customer: { ...CUSTOMER, email: "nope" } })), 400);
  assert.equal(await bad(orderBody("bank", { customer: { ...CUSTOMER, zip: "123" } })), 400);
  assert.equal(await bad(orderBody("bank", { customer: { ...CUSTOMER, state: "ZZ" } })), 400);
  assert.equal(await bad(orderBody("bank", { website: "spam" })), 400);
  assert.equal(await bad({ ...orderBody("bank"), items: [] }), 400);
});

/* ---------------- payment methods + link builders ---------------- */
test("all five methods are on by default and can be switched off", () => {
  assert.deepEqual(enabledMethods({}), ["stripe", "venmo", "cashapp", "paypal", "bank"]);
  assert.deepEqual(enabledMethods({ PAYMENT_METHODS: "bank, venmo,nope" }), ["bank", "venmo"]);
  return handleCheckoutConfig(null, { PAYMENT_METHODS: "venmo,bank" }).json().then((d) => assert.deepEqual(d.methods.map((m) => m.id), ["venmo", "bank"]));
});

test("link builders: Venmo, Cash App, PayPal URLs with encoded amount and note", () => {
  assert.equal(buildPayLink("venmo", "YOUR-VENMO-HANDLE", 4250, "BG-10001"), "https://venmo.com/YOUR-VENMO-HANDLE?txn=pay&amount=42.50&note=Order%20BG-10001");
  assert.equal(buildPayLink("cashapp", "YOUR-CASHTAG", 4250, "BG-10001"), "https://cash.app/$YOUR-CASHTAG/42.50?note=Order%20BG-10001");
  assert.equal(buildPayLink("paypal", "YOUR-PAYPAL-HANDLE", 4250, "BG-10001"), "https://www.paypal.me/YOUR-PAYPAL-HANDLE/42.50USD?note=Order%20BG-10001");
  assert.equal(buildPayLink("venmo", "@Pat", 100005, "BG-10002"), "https://venmo.com/Pat?txn=pay&amount=1000.05&note=Order%20BG-10002");
  assert.equal(buildPayLink("cashapp", "$PatCash", 5, "BG-10003"), "https://cash.app/$PatCash/0.05?note=Order%20BG-10003");
  // A bad handle (spaces, slashes, query tricks) falls back to the placeholder instead of building a weird URL.
  assert.equal(cleanHandle("evil/../x?y=1"), "");
  assert.match(buildPayLink("venmo", "a b&c", 100, "BG-1"), /^https:\/\/venmo\.com\/YOUR-VENMO-HANDLE\?/);
  const u = new URL(buildPayLink("venmo", "Pat", 1999, "BG-10009"));
  assert.equal(u.searchParams.get("note"), "Order BG-10009");
  assert.equal(u.searchParams.get("amount"), "19.99");
  assert.equal(MANUAL_LINK_METHODS.venmo.profileUrl("Pat"), "https://venmo.com/u/Pat");
});

test("bank details come only from env, inside paymentInstructions", () => {
  const order = { payment_method: "bank", total_cents: 1234, order_number: "BG-10001" };
  const p = paymentInstructions(order, { BANK_ACCOUNT_NAME: "Barks and Goods LLC", BANK_NAME: "Test Bank", BANK_ROUTING_NUMBER: "111000025", BANK_ACCOUNT_NUMBER: "123456789", BANK_ACCOUNT_TYPE: "Checking" });
  assert.equal(p.routingNumber, "111000025"); assert.equal(p.reference, "BG-10001"); assert.equal(p.amount, "12.34"); assert.equal(p.configured, true);
  assert.equal(paymentInstructions(order, {}).configured, false);
  assert.equal(p.accountType, "Checking");
  assert.equal(paymentInstructions(order, { BANK_ACCOUNT_NAME: "A", BANK_ROUTING_NUMBER: "1", BANK_ACCOUNT_NUMBER: "2" }).accountType, "");
  assert.match(paymentInstructions(order, { BANK_ACCOUNT_TYPE: "Savings" }).accountType, /^Savings$/);
});

/* ---------------- orders, confirmation, order-status ---------------- */
test("bank and Venmo orders: created awaiting payment, confirmation needs the secret link", async () => {
  const env = baseEnv({ BANK_ACCOUNT_NAME: "BG LLC", BANK_NAME: "Bank", BANK_ROUTING_NUMBER: "111000025", BANK_ACCOUNT_NUMBER: "999", VENMO_USERNAME: "PatVenmo" });
  const bank = await place(env, "bank");
  assert.equal(bank.res.status, 201);
  assert.match(bank.data.orderNumber, /^BG-1000\d$/);
  assert.equal(bank.data.payment.kind, "bank");
  assert.equal(bank.data.payment.accountNumber, "999");
  const row = await env.DB.prepare("SELECT * FROM orders WHERE order_number = ?").bind(bank.data.orderNumber).first();
  assert.equal(row.status, "awaiting_payment");
  assert.equal(row.total_cents, row.subtotal_cents + row.shipping_cents);
  const venmo = await place(env, "venmo");
  assert.equal(venmo.data.payment.url.startsWith("https://venmo.com/PatVenmo?txn=pay&amount="), true);
  // Confirmation: right token works, wrong token is a generic 404.
  const ok = await handleConfirmation(new Request("https://shop.test/api/order-confirmation?order=" + bank.data.orderNumber + "&t=" + bank.data.accessToken), env);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).payment.routingNumber, "111000025");
  const bad = await handleConfirmation(new Request("https://shop.test/api/order-confirmation?order=" + bank.data.orderNumber + "&t=" + "0".repeat(48)), env);
  assert.equal(bad.status, 404);
});

test("order-status: number AND email must match, same generic 404 otherwise, no address returned", async () => {
  const env = baseEnv();
  const { data } = await place(env, "cashapp");
  const ok = await lookupPublicStatus(env.DB, data.orderNumber.toLowerCase(), "  PAT@example.com ");
  assert.equal(ok.status, 200);
  assert.equal(ok.body.status, "awaiting_payment");
  assert.equal(JSON.stringify(ok.body).includes("Main St"), false);
  const wrongEmail = await lookupPublicStatus(env.DB, data.orderNumber, "someone@else.com");
  const wrongNum = await lookupPublicStatus(env.DB, "BG-99999", "pat@example.com");
  assert.equal(wrongEmail.status, 404); assert.equal(wrongNum.status, 404);
  assert.deepEqual(wrongEmail.body, wrongNum.body);
  assert.equal((await lookupPublicStatus(env.DB, "1001", "pat@example.com")).status, 400);
  // Through the real endpoint (public mode = no Authorization header).
  const res = await handleOrderStatus(new Request("https://shop.test/api/order-status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderNumber: data.orderNumber, email: "pat@example.com" }) }), env);
  assert.equal(res.status, 200);
  // Jarvis mode still requires the key and reads BG- orders from D1.
  const j = await handleOrderStatus(new Request("https://shop.test/api/order-status", { method: "POST", headers: { Authorization: "Bearer jk-0123456789", "Content-Type": "application/json" }, body: JSON.stringify({ orderNumber: data.orderNumber, email: "pat@example.com" }) }), { ...env, JARVIS_API_KEY: "jk-0123456789" });
  assert.equal(j.status, 200);
  const jBad = await handleOrderStatus(new Request("https://shop.test/api/order-status", { method: "POST", headers: { Authorization: "Bearer wrong", "Content-Type": "application/json" }, body: "{}" }), { ...env, JARVIS_API_KEY: "jk-0123456789" });
  assert.equal(jBad.status, 401);
});

test("Stripe without a key fails cleanly before creating an order", async () => {
  const env = baseEnv();
  const { res, data } = await place(env, "stripe");
  assert.equal(res.status, 503);
  assert.equal(data.error, "stripe_not_configured");
  assert.match(data.message, /Card payments aren't switched on yet/);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM orders").first()).n, 0);
});

/* ---------------- webhook + mark paid (idempotent) ---------------- */
async function stripeOrder(env) {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" }), { status: 200 }); };
  const ctx = makeCtx();
  const res = await handleCreateOrder(orderReq(orderBody("stripe")), env, ctx, { fetchImpl });
  await ctx.settle();
  return { data: await res.json(), calls };
}
async function signedEvent(secret, event, t = Math.floor(Date.now() / 1000)) {
  const body = JSON.stringify(event);
  return new Request("https://shop.test/api/stripe-webhook", { method: "POST", headers: { "Stripe-Signature": "t=" + t + ",v1=" + (await hmacSha256Hex(secret, t + "." + body)) }, body });
}

test("Stripe: session created with form encoding; webhook marks paid once and sends to CJ once", async () => {
  const env = baseEnv({ STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x" }); // no CJ key = dry run
  const { data, calls } = await stripeOrder(env);
  assert.equal(data.redirectUrl, "https://checkout.stripe.com/c/pay/cs_test_1");
  assert.equal(calls[0].url, "https://api.stripe.com/v1/checkout/sessions");
  assert.equal(calls[0].init.headers["Content-Type"], "application/x-www-form-urlencoded");
  assert.match(calls[0].init.body, /metadata%5Border_id%5D=1/);
  const order = await env.DB.prepare("SELECT * FROM orders WHERE order_number = ?").bind(data.orderNumber).first();
  assert.equal(order.status, "pending_payment");
  const event = { id: "evt_1", type: "checkout.session.completed", data: { object: { id: "cs_test_1", payment_status: "paid", amount_total: order.total_cents, payment_intent: "pi_1", metadata: { order_id: String(order.id) } } } };
  for (let i = 0; i < 3; i++) {
    const ctx = makeCtx();
    const res = await handleStripeWebhook(await signedEvent("whsec_x", event), env, ctx, { fetchImpl: noFetch });
    await ctx.settle();
    assert.equal(res.status, 200);
    assert.equal((await res.json()).changed, i === 0);
  }
  const after = await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(order.id).first();
  assert.equal(after.status, "paid"); assert.equal(after.paid_via, "stripe_webhook"); assert.equal(after.cj_status, "dry_run");
  const ev = (await env.DB.prepare("SELECT type FROM order_events WHERE order_id = ?").bind(order.id).all()).results.map((r) => r.type);
  assert.equal(ev.filter((t) => t === "paid").length, 1);
  assert.equal(ev.filter((t) => t === "cj_dry_run").length, 1);
  // Bad signature and wrong amount are rejected / ignored.
  const forged = new Request("https://shop.test/api/stripe-webhook", { method: "POST", headers: { "Stripe-Signature": "t=1,v1=00" }, body: JSON.stringify(event) });
  assert.equal((await handleStripeWebhook(forged, env, makeCtx())).status, 400);
});

test("Stripe webhook ignores an amount that doesn't match the order", async () => {
  const env = baseEnv({ STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_x" });
  const { data } = await stripeOrder(env);
  const order = await env.DB.prepare("SELECT * FROM orders WHERE order_number = ?").bind(data.orderNumber).first();
  const event = { id: "evt_2", type: "checkout.session.completed", data: { object: { id: "cs_test_1", payment_status: "paid", amount_total: 1, metadata: { order_id: String(order.id) } } } };
  const res = await handleStripeWebhook(await signedEvent("whsec_x", event), env, makeCtx(), { fetchImpl: noFetch });
  assert.equal((await res.json()).ignored, "amount mismatch");
  assert.equal((await env.DB.prepare("SELECT status FROM orders WHERE id = ?").bind(order.id).first()).status, "pending_payment");
});

test("admin: no token / wrong token / no ADMIN_TOKEN configured are all refused", async () => {
  const env = baseEnv();
  assert.equal((await handleAdmin(adminReq("orders", "GET", null), env)).status, 401);
  assert.equal((await handleAdmin(adminReq("orders", "GET", "wrong-token-wrong-token"), env)).status, 401);
  assert.equal((await handleAdmin(adminReq("orders", "GET", ADMIN.slice(0, -1)), env)).status, 401);
  assert.equal((await handleAdmin(adminReq("orders.csv", "GET", null), env)).status, 401);
  assert.equal((await handleAdmin(adminReq("orders/BG-10001/mark-paid", "POST", null), env)).status, 401);
  assert.equal((await handleAdmin(adminReq("orders", "GET", ADMIN), { ...env, ADMIN_TOKEN: "" })).status, 503);
  assert.equal((await handleSyncTracking(new Request("https://shop.test/api/sync-tracking", { method: "POST" }), env)).status, 401);
  assert.equal((await handleAdmin(adminReq("orders", "GET", ADMIN), env)).status, 200);
});

test("admin mark-paid is idempotent and hands off to CJ once (dry run)", async () => {
  const env = baseEnv();
  const { data } = await place(env, "venmo");
  const list = await (await handleAdmin(adminReq("orders?status=awaiting_payment"), env)).json();
  assert.equal(list.orders.length, 1);
  const first = await (await handleAdmin(adminReq("orders/" + data.orderNumber + "/mark-paid", "POST"), env, makeCtx(), { fetchImpl: noFetch })).json();
  assert.equal(first.changed, true); assert.equal(first.cj.dryRun, true);
  const second = await (await handleAdmin(adminReq("orders/" + data.orderNumber + "/mark-paid", "POST"), env, makeCtx(), { fetchImpl: noFetch })).json();
  assert.equal(second.changed, false); assert.equal(second.cj, null);
  const detail = await (await handleAdmin(adminReq("orders/" + data.orderNumber), env)).json();
  assert.equal(detail.order.status, "paid"); assert.equal(detail.order.access_token, undefined);
  assert.equal(detail.events.filter((e) => e.type === "cj_dry_run").length, 1);
});

/* ---------------- CJ ---------------- */
function cjMock({ existing = null, failCreate = false } = {}) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const u = String(url);
    const ok = (data) => new Response(JSON.stringify({ code: 200, result: true, message: "Success", data }), { status: 200 });
    if (u.endsWith("/authentication/getAccessToken")) return ok({ accessToken: "cj_tok", accessTokenExpiryDate: new Date(Date.now() + 10 * 86400000).toISOString() });
    if (u.includes("/shopping/order/getOrderDetail")) return existing ? ok(existing) : new Response(JSON.stringify({ code: 1600104, result: false, message: "order not found" }));
    if (u.includes("/logistic/freightCalculate")) return ok([{ logisticName: "CJPacket", logisticPrice: 5 }, { logisticName: "USPS", logisticPrice: 3.2 }]);
    if (u.includes("/shopping/order/createOrderV2")) return failCreate ? new Response(JSON.stringify({ code: 1600001, result: false, message: "Insufficient stock" })) : ok({ orderId: "CJ123" });
    return new Response("{}", { status: 404 });
  };
  fn.calls = calls;
  return fn;
}
async function paidMappedOrder(env) {
  const { data } = await place(env, "bank");
  await env.DB.prepare("UPDATE order_items SET cj_vid = 'VID-' || id").run();
  await env.DB.prepare("UPDATE orders SET status = 'paid' WHERE order_number = ?").bind(data.orderNumber).run();
  return (await env.DB.prepare("SELECT * FROM orders WHERE order_number = ?").bind(data.orderNumber).first());
}

test("CJ payload: address, vids, create-only by default, missing mapping reported", () => {
  const order = { order_number: "BG-10001", country: "US", state: "TX", city: "Austin", zip: "78701", customer_name: "Pat Tester", address1: "1 Main St", address2: "", phone: "5125550100", email: "p@e.co" };
  const { payload, problems } = buildCjPayload(order, [{ cj_vid: "V1", quantity: 2, title: "A", variant_id: "1" }, { cj_sku: "CJSKU1", quantity: 1, title: "B", variant_id: "2" }], { logisticName: "USPS" });
  assert.equal(payload.payType, 3);
  assert.equal(payload.orderNumber, "BG-10001");
  assert.equal(payload.shippingProvince, "TX");
  assert.deepEqual(payload.products, [{ vid: "V1", quantity: 2 }, { sku: "CJSKU1", quantity: 1 }]);
  assert.deepEqual(problems, []);
  assert.equal(buildCjPayload(order, [], { autoPay: true }).payload.payType, 2);
  assert.match(buildCjPayload(order, [{ quantity: 1, title: "No map", variant_id: "3" }]).problems[0], /No CJ variant id/);
});

test("CJ live send with mocked fetch: token cached in D1, cheapest shipping, one order, retries don't duplicate", async () => {
  const env = baseEnv({ CJ_API_KEY: "test-cj-key", CJ_DRY_RUN: "false" });
  const order = await paidMappedOrder(env);
  const f = cjMock();
  const r1 = await sendOrderToCj(env, env.DB, order.id, { fetchImpl: f, minIntervalMs: 0 });
  assert.equal(r1.ok, true); assert.equal(r1.cjOrderId, "CJ123");
  const create = f.calls.find((c) => c.url.includes("createOrderV2"));
  const body = JSON.parse(create.init.body);
  assert.equal(body.logisticName, "USPS"); assert.equal(body.payType, 3); assert.equal(body.products.length, 2);
  assert.equal(create.init.headers["CJ-Access-Token"], "cj_tok");
  const row = await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(order.id).first();
  assert.equal(row.status, "sent_to_supplier"); assert.equal(row.cj_status, "created");
  assert.ok(await env.DB.prepare("SELECT value FROM settings WHERE key = 'cj_token'").first());
  const r2 = await sendOrderToCj(env, env.DB, order.id, { fetchImpl: f, minIntervalMs: 0 });
  assert.equal(r2.skipped, true);
  assert.equal(f.calls.filter((c) => c.url.includes("createOrderV2")).length, 1);
  assert.equal(f.calls.filter((c) => c.url.includes("getAccessToken")).length, 1);
});

test("CJ: failure is recorded, retry finds the existing CJ order instead of creating a second", async () => {
  const env = baseEnv({ CJ_API_KEY: "test-cj-key", CJ_DRY_RUN: "false" });
  const order = await paidMappedOrder(env);
  const r1 = await sendOrderToCj(env, env.DB, order.id, { fetchImpl: cjMock({ failCreate: true }), minIntervalMs: 0 });
  assert.equal(r1.ok, false);
  let row = await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(order.id).first();
  assert.equal(row.cj_status, "failed"); assert.match(row.cj_last_error, /Insufficient stock/);
  const f2 = cjMock({ existing: { orderId: "CJ-EXISTING" } });
  const r2 = await sendOrderToCj(env, env.DB, order.id, { fetchImpl: f2, minIntervalMs: 0 });
  assert.equal(r2.cjOrderId, "CJ-EXISTING");
  assert.equal(f2.calls.filter((c) => c.url.includes("createOrderV2")).length, 0);
  // Unpaid orders are not sent unless SEND_UNPAID_TO_CJ=true.
  const { data } = await place(env, "paypal");
  const o2 = await env.DB.prepare("SELECT id FROM orders WHERE order_number = ?").bind(data.orderNumber).first();
  assert.equal((await sendOrderToCj(env, env.DB, o2.id, { fetchImpl: noFetch })).error, "not_paid");
});

test("CJ live with an unmapped item fails safely (no network order call)", async () => {
  const env = baseEnv({ CJ_API_KEY: "k", CJ_DRY_RUN: "false" });
  const { data } = await place(env, "bank");
  await env.DB.prepare("UPDATE orders SET status = 'paid' WHERE order_number = ?").bind(data.orderNumber).run();
  await env.DB.prepare("UPDATE order_items SET cj_vid = NULL, cj_sku = NULL").run();
  const o = await env.DB.prepare("SELECT id FROM orders WHERE order_number = ?").bind(data.orderNumber).first();
  const r = await sendOrderToCj(env, env.DB, o.id, { fetchImpl: noFetch });
  assert.equal(r.ok, false); assert.match(r.message, /cj-variant-map/);
});

test("CJ: an order mixing CJ and non-CJ items sends only the CJ items and flags the rest", async () => {
  const env = baseEnv({ CJ_API_KEY: "k", CJ_DRY_RUN: "false" });
  const order = await paidMappedOrder(env);
  const first = await env.DB.prepare("SELECT MIN(id) id FROM order_items WHERE order_id = ?").bind(order.id).first();
  await env.DB.prepare("UPDATE order_items SET cj_vid = NULL, cj_sku = NULL WHERE id = ?").bind(first.id).run();
  const f = cjMock();
  const r = await sendOrderToCj(env, env.DB, order.id, { fetchImpl: f, minIntervalMs: 0 });
  assert.equal(r.ok, true); assert.equal(r.unmapped, 1);
  assert.equal(JSON.parse(f.calls.find((c) => c.url.includes("createOrderV2")).init.body).products.length, 1);
  const ev = (await env.DB.prepare("SELECT type FROM order_events WHERE order_id = ?").bind(order.id).all()).results.map((x) => x.type);
  assert.ok(ev.includes("non_cj_items"));
});

test("catalog: CJ SKUs copied from Shopify are in the server catalog", () => {
  assert.ok(Object.keys(CJ_MAP).length > 400);
  assert.ok(Object.values(CJ_MAP).every((m) => /^CJ[A-Z0-9]/i.test(m.sku || "") || m.vid));
});

/* ---------------- alerts ---------------- */
test("alert content: number, Chicago time, items, totals, customer, address, admin link (text + HTML + JSON)", async () => {
  const env = baseEnv();
  const { data } = await place(env, "bank");
  const order = await env.DB.prepare("SELECT * FROM orders WHERE order_number = ?").bind(data.orderNumber).first();
  const items = (await env.DB.prepare("SELECT * FROM order_items WHERE order_id = ?").bind(order.id).all()).results;
  const a = buildAlert({ ...order, created_at: "2026-12-10T18:30:00.000Z" }, items, "new_order", { baseUrl: "https://shop.test" });
  assert.match(a.subject, new RegExp("New order: " + data.orderNumber));
  assert.match(a.text, /Dec 10, 2026, 12:30\s?PM CT/);
  assert.match(a.text, /Bank transfer/); assert.match(a.text, /Pat Tester/); assert.match(a.text, /pat@example\.com/); assert.match(a.text, /5125550100/);
  assert.match(a.text, /1 Main St, Austin, TX 78701/);
  assert.match(a.text, new RegExp("https://shop.test/admin.html#order=" + data.orderNumber));
  assert.match(a.text, /Total: \$\d+\.\d\d/); assert.match(a.text, /Shipping \(standard\)/);
  assert.ok(a.text.includes(items[0].title));
  assert.match(a.html, /<table/); assert.ok(!a.html.includes("<script"));
  assert.equal(a.data.event, "order.new"); assert.equal(a.data.order.items.length, 2); assert.equal(a.data.order.customer.email, "pat@example.com");
  const evil = buildAlert({ ...order, customer_name: "<script>x<\/script>" }, items, "payment_confirmed");
  assert.ok(!evil.html.includes("<script>x"));
});

test("alerts: channels off without env vars, webhook signed, sent once per order and type", async () => {
  assert.deepEqual(enabledChannels({}), []);
  assert.deepEqual(enabledChannels({ RESEND_API_KEY: "re_x", ALERT_WEBHOOK_URL: "https://hook.test/x" }), ["email", "webhook"]);
  const env = baseEnv();
  const { data } = await place(env, "venmo"); // no channels: recorded as skipped, nothing sent
  const o = await env.DB.prepare("SELECT id FROM orders WHERE order_number = ?").bind(data.orderNumber).first();
  const ev = (await env.DB.prepare("SELECT type FROM order_events WHERE order_id = ?").bind(o.id).all()).results.map((r) => r.type);
  assert.ok(ev.includes("alert_skipped"));
  const calls = [];
  const f = async (url, init) => { calls.push({ url, init }); return new Response("{}", { status: 200 }); };
  const env2 = { ...env, RESEND_API_KEY: "re_test", ALERT_WEBHOOK_URL: "https://hook.test/orders", ALERT_WEBHOOK_SECRET: "hooksecret" };
  const r1 = await notifyOrder(env2, env.DB, o.id, "payment_confirmed", { fetchImpl: f });
  assert.deepEqual(r1.sent, ["email", "webhook"]);
  const r2 = await notifyOrder(env2, env.DB, o.id, "payment_confirmed", { fetchImpl: f });
  assert.equal(r2.skipped, "duplicate");
  assert.equal(calls.length, 2);
  const email = calls.find((c) => c.url === "https://api.resend.com/emails");
  const eb = JSON.parse(email.init.body);
  assert.deepEqual(eb.to, ["pmclaughlin729@gmail.com"]); assert.match(eb.from, /onboarding@resend\.dev/); assert.ok(eb.text && eb.html);
  const hook = calls.find((c) => c.url === "https://hook.test/orders");
  assert.equal(hook.init.headers["X-BG-Signature"], await signWebhookBody("hooksecret", hook.init.body));
  assert.equal(hook.init.headers["X-BG-Signature"], "sha256=" + (await hmacSha256Hex("hooksecret", hook.init.body)));
  // A failing channel is recorded, never thrown.
  const r3 = await notifyOrder({ ...env2 }, env.DB, o.id, "cj_failed", { fetchImpl: async () => new Response("no", { status: 500 }) });
  assert.deepEqual(r3.failed, ["email", "webhook"]);
});

/* ---------------- CSV log ---------------- */
test("CSV escaping: quotes, commas, newlines and formula injection", () => {
  assert.equal(csvCell('He said "hi", ok'), '"He said ""hi"", ok"');
  assert.equal(csvCell("line1\nline2"), '"line1\nline2"');
  assert.equal(csvCell("=HYPERLINK(1)"), "'=HYPERLINK(1)");
  assert.equal(csvCell("+1 555"), "'+1 555");
  assert.equal(csvCell(null), "");
  const csv = ordersToCsv([{ order_number: "BG-10001", created_at: "2026-12-10T18:30:00Z", status: "paid", payment_method: "bank", subtotal_cents: 1000, shipping_cents: 800, total_cents: 1800, customer_name: "Smith, Pat", items: "Leash x1" }]);
  const [head, row] = csv.trim().split("\r\n");
  assert.match(head, /^Order,/);
  assert.match(row, /^BG-10001,/); assert.match(row, /"Smith, Pat"/); assert.match(row, /18\.00/);
});

test("admin CSV download is the full order log", async () => {
  const env = baseEnv();
  await place(env, "bank"); await place(env, "paypal");
  const res = await handleAdmin(adminReq("orders.csv"), env);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Content-Type"), /text\/csv/);
  const lines = (await res.text()).trim().split("\r\n");
  assert.equal(lines.length, 3);
});

test("private project files are never served", () => {
  for (const p of ["/.dev.vars", "/.cj-api-key.txt", "/.admin-token.txt", "/wrangler.toml", "/tools/export-orders.mjs", "/logs/orders-log.csv", "/db/schema.sql", "/data/cj-variant-map.json", "/.env.example"]) assert.equal(isPrivatePath(p), true, p);
  for (const p of ["/", "/index.html", "/checkout.html", "/api/products.json", "/data/reviews.json"]) assert.equal(isPrivatePath(p), false, p);
});

test("CjClient caches the token in D1 between instances (CJ limits token requests)", async () => {
  const db = makeD1();
  const f = cjMock();
  await new CjClient({ apiKey: "k1", db, fetchImpl: f, minIntervalMs: 0 }).getToken();
  await new CjClient({ apiKey: "k1", db, fetchImpl: f, minIntervalMs: 0 }).getToken();
  assert.equal(f.calls.filter((c) => c.url.includes("getAccessToken")).length, 1);
  await new CjClient({ apiKey: "k2-different", db, fetchImpl: f, minIntervalMs: 0 }).getToken();
  assert.equal(f.calls.filter((c) => c.url.includes("getAccessToken")).length, 2);
});
