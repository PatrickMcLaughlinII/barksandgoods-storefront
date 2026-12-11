/**
 * Stripe, with plain fetch (no Stripe library needed).
 *  - createCheckoutSession: makes the secure Stripe payment page for an order (cards only).
 *  - verifyStripeSignature: proves a webhook really came from Stripe.
 */
import { safeEqual, hmacSha256Hex } from "./http.js";

export const STRIPE_API = "https://api.stripe.com/v1";

/** Turn a nested object into Stripe's form encoding: a[b][0][c]=x */
export function formEncode(obj, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? prefix + "[" + k + "]" : k;
    if (typeof v === "object") formEncode(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

export function buildSessionParams({ order, lines, baseUrl }) {
  const lineItems = lines.map((l) => ({
    quantity: l.quantity,
    price_data: {
      currency: "usd",
      unit_amount: l.unitPriceCents,
      product_data: { name: (l.title + (l.variantTitle ? " - " + l.variantTitle : "")).slice(0, 250) },
    },
  }));
  if (order.shippingCents > 0) {
    lineItems.push({ quantity: 1, price_data: { currency: "usd", unit_amount: order.shippingCents, product_data: { name: "Shipping (" + order.shippingMethod + ")" } } });
  }
  const back = encodeURIComponent(order.orderNumber);
  return {
    mode: "payment",
    // Cards only (Apple Pay / Google Pay show up automatically for cards).
    // Bank payments through Stripe are intentionally NOT turned on: bank transfer is offered
    // as written instructions instead (see functions/lib/payments.js).
    allowed_payment_method_types: ["card"],   // Stripe removed payment_method_types from Checkout Sessions (2026-09-30 API)
    line_items: lineItems,
    customer_email: order.email,
    client_reference_id: order.orderNumber,
    metadata: { order_id: String(order.id), order_number: order.orderNumber },
    payment_intent_data: { metadata: { order_id: String(order.id), order_number: order.orderNumber } },
    success_url: baseUrl + "/thank-you.html?order=" + back + "&t=" + encodeURIComponent(order.accessToken),
    cancel_url: baseUrl + "/checkout.html?cancelled=" + back,
  };
}

/** Create a Checkout Session. Returns { id, url }. Throws an Error with a safe message on failure. */
export async function createCheckoutSession({ secretKey, order, lines, baseUrl, fetchImpl = fetch }) {
  if (!secretKey) throw Object.assign(new Error("Card payments are not set up yet (STRIPE_SECRET_KEY is missing)."), { code: "stripe_not_configured" });
  const body = formEncode(buildSessionParams({ order, lines, baseUrl })).toString();
  const res = await fetchImpl(STRIPE_API + "/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + secretKey,
      "Content-Type": "application/x-www-form-urlencoded",
      "Idempotency-Key": "bg-checkout-" + order.orderNumber,
    },
    body,
  });
  let data = {};
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || !data.url) {
    const msg = (data.error && data.error.message) || ("HTTP " + res.status);
    throw Object.assign(new Error("Stripe error: " + msg), { code: "stripe_error" });
  }
  return { id: data.id, url: data.url };
}

/**
 * Check the Stripe-Signature header: "t=<unix time>,v1=<hex hmac>[,v1=...]".
 * signed text = t + "." + raw body, key = the webhook signing secret (whsec_...).
 */
export async function verifyStripeSignature(rawBody, header, secret, { toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000) } = {}) {
  if (!secret) return { ok: false, reason: "no_secret" };
  if (!header) return { ok: false, reason: "no_signature" };
  let t = null; const sigs = [];
  for (const part of String(header).split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim(); const v = part.slice(i + 1).trim();
    if (k === "t") t = v; else if (k === "v1") sigs.push(v);
  }
  if (!t || !/^\d+$/.test(t) || !sigs.length) return { ok: false, reason: "bad_header" };
  if (Math.abs(nowSec - Number(t)) > toleranceSec) return { ok: false, reason: "timestamp_out_of_range" };
  const expected = await hmacSha256Hex(secret, t + "." + rawBody);
  let match = false;
  for (const s of sigs) if (safeEqual(s, expected)) match = true; // check every one, no early exit
  return match ? { ok: true } : { ok: false, reason: "signature_mismatch" };
}
