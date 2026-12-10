/**
 * The order flow behind the API routes. Each handler takes (request, env, ctx, deps) and returns a Response.
 * ctx.waitUntil (Cloudflare) runs alerts and CJ sends in the background. deps.fetchImpl is for tests.
 */
import { json, errorJson, readJson, safeEqual, randomHex, siteUrl, centsToDollars, background, truthy } from "./http.js";
import { insertOrder, addEvent, getOrderById, getOrderByNumber, getItems, getEvents, markPaid, setStatus, listOrders, STATUS_LABELS, nowIso } from "./db.js";
import { priceCart, SHIPPING } from "./pricing.js";
import { validateCustomer, cleanNote, normalizeEmail } from "./validate.js";
import { ALL_METHODS, enabledMethods, isManualLink, paymentInstructions } from "./payments.js";
import { createCheckoutSession, verifyStripeSignature } from "./stripe.js";
import { sendOrderToCj, syncTracking, cjDryRun } from "./cj.js";
import { notifyOrder } from "./notify.js";
import { ORDER_LOG_SQL, ordersToCsv } from "./csv.js";

const noDb = () => errorJson(503, "not_configured", "The order database is not connected yet (D1 binding DB is missing).");
export const normalizeOrderNumber = (raw) => { const s = String(raw ?? "").trim().replace(/^#/, "").toUpperCase(); return /^BG-\d{5,9}$/.test(s) ? s : null; };

/* ---------------- GET /api/checkout-config ---------------- */
export function handleCheckoutConfig(request, env = {}) {
  const methods = enabledMethods(env).map((id) => ({ id, kind: ALL_METHODS[id].kind, label: ALL_METHODS[id].label, blurb: ALL_METHODS[id].blurb }));
  return json(200, { methods, shipping: { freeThreshold: SHIPPING.freeThresholdCents / 100, standard: SHIPPING.standardCents / 100, express: SHIPPING.expressCents / 100 }, currency: "USD" });
}

/* ---------------- POST /api/orders ---------------- */
export async function handleCreateOrder(request, env = {}, ctx = {}, { fetchImpl = fetch } = {}) {
  if (request.method !== "POST") return errorJson(405, "method_not_allowed", "Use POST.");
  if (!env.DB) return noDb();
  const db = env.DB;
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const b = body.data || {};
  if (b.website) return errorJson(400, "bad_request", "Could not place the order."); // hidden spam-trap field
  const method = String(b.paymentMethod || "").toLowerCase();
  if (!enabledMethods(env).includes(method)) return errorJson(400, "bad_payment_method", "Pick a payment method.");
  const cust = validateCustomer(b.customer);
  if (!cust.ok) return errorJson(400, "bad_customer", cust.message, { field: cust.field });
  const priced = priceCart(b.items, String(b.shippingMethod || "standard"));
  if (!priced.ok) return errorJson(priced.error === "price_mismatch" ? 409 : 400, priced.error, priced.message);
  if (method === "stripe" && !env.STRIPE_SECRET_KEY) {
    return errorJson(503, "stripe_not_configured", "Card payments aren't switched on yet. Please choose another payment method, or try again later.");
  }
  const c = cust.value;
  const accessToken = randomHex(24);
  const order = {
    accessToken, status: method === "stripe" ? "pending_payment" : "awaiting_payment", paymentMethod: method,
    subtotalCents: priced.subtotalCents, shippingCents: priced.shippingCents, totalCents: priced.totalCents, shippingMethod: String(b.shippingMethod || "standard"),
    email: c.email, name: c.name, phone: c.phone, address1: c.address1, address2: c.address2, city: c.city, state: c.state, zip: c.zip, country: c.country,
    note: cleanNote(b.note),
  };
  const { id, orderNumber } = await insertOrder(db, order, priced.lines);
  await addEvent(db, id, "order_created", "Order placed with " + method + ", total $" + centsToDollars(priced.totalCents));
  const base = siteUrl(env, request);
  background(ctx, notifyOrder(env, db, id, "new_order", { fetchImpl, baseUrl: base }));
  const thankYouUrl = "/thank-you.html?order=" + encodeURIComponent(orderNumber) + "&t=" + accessToken;

  if (method === "stripe") {
    try {
      const s = await createCheckoutSession({ secretKey: env.STRIPE_SECRET_KEY, order: { ...order, id, orderNumber }, lines: priced.lines, baseUrl: base, fetchImpl });
      await db.prepare("UPDATE orders SET stripe_session_id = ?, updated_at = ? WHERE id = ?").bind(s.id, nowIso(), id).run();
      await addEvent(db, id, "stripe_session_created", "Stripe checkout page created", { session: s.id });
      return json(201, { orderNumber, paymentMethod: method, redirectUrl: s.url });
    } catch (e) {
      await setStatus(db, id, "cancelled", ["pending_payment"]);
      await addEvent(db, id, "stripe_failed", e.message);
      return errorJson(502, "stripe_error", "We couldn't open the card payment page. Please try again, or choose another payment method.");
    }
  }
  if (truthy(env.SEND_UNPAID_TO_CJ)) background(ctx, sendOrderToCj(env, db, id, { fetchImpl, baseUrl: base }));
  const saved = await getOrderById(db, id);
  return json(201, { orderNumber, paymentMethod: method, accessToken, thankYouUrl, total: centsToDollars(priced.totalCents), payment: paymentInstructions(saved, env) });
}

function itemsView(items) {
  return items.map((i) => ({ title: i.title, variant: i.variant_title || null, quantity: i.quantity, unitPrice: centsToDollars(i.unit_price_cents), lineTotal: centsToDollars(i.line_total_cents) }));
}

/* ---------------- GET /api/order-confirmation?order=BG-10001&t=<token> ---------------- */
export async function handleConfirmation(request, env = {}) {
  if (!env.DB) return noDb();
  const u = new URL(request.url);
  const num = normalizeOrderNumber(u.searchParams.get("order"));
  const t = String(u.searchParams.get("t") || "");
  const notFound = () => errorJson(404, "not_found", "We couldn't find that order.");
  if (!num || !/^[a-f0-9]{48}$/.test(t)) return notFound();
  const o = await getOrderByNumber(env.DB, num);
  if (!o || !safeEqual(t, o.access_token)) return notFound();
  const items = await getItems(env.DB, o.id);
  return json(200, {
    orderNumber: o.order_number, status: o.status, statusLabel: STATUS_LABELS[o.status] || o.status, paymentMethod: o.payment_method,
    placedAt: o.created_at, email: o.email, items: itemsView(items),
    subtotal: centsToDollars(o.subtotal_cents), shipping: centsToDollars(o.shipping_cents), total: centsToDollars(o.total_cents),
    payment: paymentInstructions(o, env),
  });
}

/* ---------------- public order-status (order number + email must both match) ---------------- */
export async function lookupPublicStatus(db, orderNumberRaw, emailRaw) {
  const num = normalizeOrderNumber(orderNumberRaw);
  const email = normalizeEmail(emailRaw);
  if (!num || !email) return { status: 400, body: { error: "bad_request", message: "Enter your order number (like BG-10001) and the email you used." } };
  const o = await getOrderByNumber(db, num);
  if (!o || !safeEqual(String(o.email).toLowerCase(), email)) {
    return { status: 404, body: { error: "not_found", message: "No order matches that order number and email." } };
  }
  const items = await getItems(db, o.id);
  return { status: 200, body: {
    orderNumber: o.order_number, status: o.status, statusLabel: STATUS_LABELS[o.status] || o.status,
    placedAt: o.created_at, paymentMethod: o.payment_method, paidAt: o.paid_at || null,
    items: itemsView(items).map(({ title, variant, quantity }) => ({ title, variant, quantity })),
    total: centsToDollars(o.total_cents),
    tracking: o.tracking_number ? { number: o.tracking_number, carrier: o.tracking_carrier || null, url: o.tracking_url || null } : null,
    shippedAt: o.shipped_at || null, deliveredAt: o.delivered_at || null,
  } };
}

/* ---------------- POST /api/stripe-webhook ---------------- */
export async function handleStripeWebhook(request, env = {}, ctx = {}, { fetchImpl = fetch, nowSec } = {}) {
  if (request.method !== "POST") return errorJson(405, "method_not_allowed", "Use POST.");
  if (!env.STRIPE_WEBHOOK_SECRET) return errorJson(503, "not_configured", "STRIPE_WEBHOOK_SECRET is not set.");
  const raw = await request.text();
  const v = await verifyStripeSignature(raw, request.headers.get("Stripe-Signature"), env.STRIPE_WEBHOOK_SECRET, nowSec ? { nowSec } : {});
  if (!v.ok) return errorJson(400, "bad_signature", "Signature check failed.");
  if (!env.DB) return noDb(); // Stripe retries later
  let event;
  try { event = JSON.parse(raw); } catch { return errorJson(400, "bad_request", "Bad JSON."); }
  const s = (event.data && event.data.object) || {};
  const orderId = Number(s.metadata && s.metadata.order_id);
  if (!orderId) return json(200, { received: true, ignored: "no order id" });
  const db = env.DB;
  const order = await getOrderById(db, orderId);
  if (!order) return json(200, { received: true, ignored: "unknown order" });
  if (order.stripe_session_id && s.id && order.stripe_session_id !== s.id) {
    await addEvent(db, orderId, "stripe_mismatch", "Webhook session id does not match this order", { session: s.id });
    return json(200, { received: true, ignored: "session mismatch" });
  }
  const base = siteUrl(env, request);
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    if (s.payment_status !== "paid") return json(200, { received: true, ignored: "not paid yet" });
    if (Number(s.amount_total) !== Number(order.total_cents)) {
      await addEvent(db, orderId, "stripe_amount_mismatch", "Stripe amount " + s.amount_total + " does not match order total " + order.total_cents);
      return json(200, { received: true, ignored: "amount mismatch" });
    }
    const changed = await markPaid(db, orderId, "stripe_webhook", { paymentIntent: s.payment_intent || null });
    if (changed) {
      await addEvent(db, orderId, "paid", "Card payment confirmed by Stripe", { session: s.id, event: event.id });
      background(ctx, notifyOrder(env, db, orderId, "payment_confirmed", { fetchImpl, baseUrl: base }));
      background(ctx, sendOrderToCj(env, db, orderId, { fetchImpl, baseUrl: base }));
    }
    return json(200, { received: true, changed });
  }
  if (event.type === "checkout.session.expired") {
    const changed = await setStatus(db, orderId, "cancelled", ["pending_payment"]);
    if (changed) await addEvent(db, orderId, "cancelled", "Stripe checkout page expired without payment");
    return json(200, { received: true, changed });
  }
  return json(200, { received: true, ignored: event.type });
}

/* ---------------- admin actions ---------------- */
export async function adminOrderDetail(db, num) {
  const o = await getOrderByNumber(db, num);
  if (!o) return null;
  const { access_token, ...safe } = o;
  return { order: safe, items: await getItems(db, o.id), events: await getEvents(db, o.id) };
}

export async function adminMarkPaid(env, db, num, { fetchImpl = fetch, baseUrl = "", ctx } = {}) {
  const o = await getOrderByNumber(db, num);
  if (!o) return { status: 404, body: { error: "not_found", message: "No such order." } };
  const changed = await markPaid(db, o.id, "admin");
  let cj = null;
  if (changed) {
    await addEvent(db, o.id, "paid", "Marked paid by admin (" + o.payment_method + ")");
    background(ctx, notifyOrder(env, db, o.id, "payment_confirmed", { fetchImpl, baseUrl }));
    cj = await sendOrderToCj(env, db, o.id, { fetchImpl, baseUrl });
  }
  return { status: 200, body: { ok: true, changed, message: changed ? "Marked paid." : "Already marked paid (nothing changed).", cj, order: (await adminOrderDetail(db, num)).order } };
}

export async function adminRetryCj(env, db, num, { fetchImpl = fetch, baseUrl = "" } = {}) {
  const o = await getOrderByNumber(db, num);
  if (!o) return { status: 404, body: { error: "not_found", message: "No such order." } };
  const cj = await sendOrderToCj(env, db, o.id, { fetchImpl, baseUrl });
  return { status: 200, body: { ok: cj.ok, cj, order: (await adminOrderDetail(db, num)).order } };
}

export async function adminOrdersCsv(db) {
  const r = await db.prepare(ORDER_LOG_SQL).all();
  return ordersToCsv(r.results || []);
}

export { listOrders, syncTracking, cjDryRun };
