/**
 * Order alerts: "New order", "Payment confirmed", "CJ order failed".
 *
 * Channels (each one is ON only when its settings exist):
 *   Email   (Resend): RESEND_API_KEY, ALERT_EMAIL_TO (default pmclaughlin729@gmail.com),
 *                     ALERT_EMAIL_FROM (default "Barks and Goods <onboarding@resend.dev>")
 *   Webhook:          ALERT_WEBHOOK_URL, optional ALERT_WEBHOOK_SECRET -> header X-BG-Signature: sha256=<hex HMAC of the body>
 *
 * Rules: an alert is sent at most once per order and type (order_alerts table), it never throws,
 * and every result (sent / failed / skipped) is written to order_events. Call it inside
 * context.waitUntil (see background() in http.js) so the customer never waits for it.
 */
import { getOrderById, getItems, addEvent, nowIso, STATUS_LABELS } from "./db.js";
import { centsToDollars, hmacSha256Hex } from "./http.js";

export const ALERT_TYPES = {
  new_order: { event: "order.new", title: "New order" },
  payment_confirmed: { event: "order.payment_confirmed", title: "Payment confirmed" },
  cj_failed: { event: "order.cj_failed", title: "CJ order failed" },
};
const METHOD_LABELS = { stripe: "Card (Stripe)", venmo: "Venmo", cashapp: "Cash App", paypal: "PayPal", bank: "Bank transfer" };
export const DEFAULT_ALERT_EMAIL = "pmclaughlin729@gmail.com";
export const DEFAULT_ALERT_FROM = "Barks and Goods <onboarding@resend.dev>";

export function chicagoTime(iso) {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) + " CT";
  } catch { return String(iso); }
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** Build the alert in three forms: JSON (webhook), plain text and simple HTML (email). */
export function buildAlert(order, items, type, { baseUrl = "", extra = {} } = {}) {
  const def = ALERT_TYPES[type];
  if (!def) throw new Error("Unknown alert type " + type);
  const adminUrl = (baseUrl || "") + "/admin.html#order=" + encodeURIComponent(order.order_number);
  const data = {
    event: def.event,
    type,
    sentAt: nowIso(),
    order: {
      orderNumber: order.order_number,
      status: order.status,
      statusLabel: STATUS_LABELS[order.status] || order.status,
      paymentMethod: order.payment_method,
      paymentMethodLabel: METHOD_LABELS[order.payment_method] || order.payment_method,
      createdAt: order.created_at,
      createdAtChicago: chicagoTime(order.created_at),
      currency: order.currency || "USD",
      subtotal: centsToDollars(order.subtotal_cents),
      shipping: centsToDollars(order.shipping_cents),
      shippingMethod: order.shipping_method,
      total: centsToDollars(order.total_cents),
      customer: { name: order.customer_name, email: order.email, phone: order.phone || null },
      shippingAddress: { address1: order.address1, address2: order.address2 || null, city: order.city, state: order.state, zip: order.zip, country: order.country },
      items: items.map((i) => ({ title: i.title, variant: i.variant_title || null, quantity: i.quantity, unitPrice: centsToDollars(i.unit_price_cents), lineTotal: centsToDollars(i.line_total_cents) })),
      cjStatus: order.cj_status, cjOrderId: order.cj_order_id || null,
      adminUrl,
    },
    extra: extra || {},
  };
  const o = data.order;
  const subject = def.title + ": " + o.orderNumber + " - $" + o.total + " (" + o.paymentMethodLabel + ")";
  const addr = [o.shippingAddress.address1, o.shippingAddress.address2, o.shippingAddress.city + ", " + o.shippingAddress.state + " " + o.shippingAddress.zip, o.shippingAddress.country].filter(Boolean);
  const lines = [
    def.title + " - Barks and Goods",
    "",
    "Order: " + o.orderNumber,
    "Placed: " + o.createdAtChicago,
    "Status: " + o.statusLabel,
    "Payment method: " + o.paymentMethodLabel,
    extra && extra.error ? "Problem: " + extra.error : null,
    "",
    "Items:",
    ...o.items.map((i) => "  - " + i.title + (i.variant ? " (" + i.variant + ")" : "") + " x" + i.quantity + " @ $" + i.unitPrice + " = $" + i.lineTotal),
    "",
    "Subtotal: $" + o.subtotal,
    "Shipping (" + o.shippingMethod + "): $" + o.shipping,
    "Total: $" + o.total,
    "",
    "Customer: " + o.customer.name,
    "Email: " + o.customer.email,
    o.customer.phone ? "Phone: " + o.customer.phone : null,
    "Ship to: " + addr.join(", "),
    "",
    "Open in admin: " + adminUrl,
  ].filter((l) => l !== null);
  const text = lines.join("\n");
  const row = (k, v) => "<tr><td style=\"padding:4px 12px 4px 0;color:#666\">" + esc(k) + "</td><td style=\"padding:4px 0\">" + v + "</td></tr>";
  const html = "<div style=\"font-family:Arial,sans-serif;font-size:14px;color:#222\">" +
    "<h2 style=\"margin:0 0 12px\">" + esc(def.title) + ": " + esc(o.orderNumber) + "</h2>" +
    (extra && extra.error ? "<p style=\"color:#b00020\"><strong>Problem:</strong> " + esc(extra.error) + "</p>" : "") +
    "<table>" + row("Placed", esc(o.createdAtChicago)) + row("Status", esc(o.statusLabel)) + row("Payment", esc(o.paymentMethodLabel)) + "</table>" +
    "<h3 style=\"margin:16px 0 6px\">Items</h3><table style=\"border-collapse:collapse\">" +
    "<tr><th align=\"left\">Item</th><th align=\"right\">Qty</th><th align=\"right\">Price</th><th align=\"right\">Total</th></tr>" +
    o.items.map((i) => "<tr><td style=\"padding:3px 12px 3px 0\">" + esc(i.title) + (i.variant ? " <span style=\"color:#666\">(" + esc(i.variant) + ")</span>" : "") +
      "</td><td align=\"right\">" + i.quantity + "</td><td align=\"right\">$" + i.unitPrice + "</td><td align=\"right\">$" + i.lineTotal + "</td></tr>").join("") +
    "</table><table style=\"margin-top:8px\">" + row("Subtotal", "$" + o.subtotal) + row("Shipping (" + esc(o.shippingMethod) + ")", "$" + o.shipping) + row("<strong>Total</strong>", "<strong>$" + o.total + "</strong>") + "</table>" +
    "<h3 style=\"margin:16px 0 6px\">Customer</h3><table>" + row("Name", esc(o.customer.name)) + row("Email", esc(o.customer.email)) +
    (o.customer.phone ? row("Phone", esc(o.customer.phone)) : "") + row("Ship to", addr.map(esc).join("<br>")) + "</table>" +
    "<p style=\"margin-top:16px\"><a href=\"" + esc(adminUrl) + "\">Open this order in admin</a></p></div>";
  return { subject, text, html, data };
}

export function enabledChannels(env = {}) {
  const ch = [];
  if (env.RESEND_API_KEY) ch.push("email");
  if (env.ALERT_WEBHOOK_URL && /^https?:\/\//i.test(String(env.ALERT_WEBHOOK_URL))) ch.push("webhook");
  return ch;
}

async function sendEmail(env, alert, fetchImpl) {
  const res = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.ALERT_EMAIL_FROM || DEFAULT_ALERT_FROM,
      to: String(env.ALERT_EMAIL_TO || DEFAULT_ALERT_EMAIL).split(",").map((s) => s.trim()).filter(Boolean),
      subject: alert.subject, text: alert.text, html: alert.html,
    }),
  });
  if (!res.ok) { let m = ""; try { m = (await res.json()).message || ""; } catch { /* */ } throw new Error("Resend HTTP " + res.status + (m ? ": " + m : "")); }
}

export async function signWebhookBody(secret, body) { return "sha256=" + (await hmacSha256Hex(secret, body)); }

async function sendWebhook(env, alert, fetchImpl) {
  const body = JSON.stringify(alert.data);
  const headers = { "Content-Type": "application/json", "User-Agent": "BarksAndGoods-Alerts/1", "X-BG-Event": alert.data.event };
  if (env.ALERT_WEBHOOK_SECRET) headers["X-BG-Signature"] = await signWebhookBody(env.ALERT_WEBHOOK_SECRET, body);
  const res = await fetchImpl(env.ALERT_WEBHOOK_URL, { method: "POST", headers, body });
  if (!res.ok) throw new Error("Webhook HTTP " + res.status);
}

/** Send an alert once. Never throws. Returns { sent: [...], failed: [...], skipped? }. */
export async function notifyOrder(env, db, orderId, type, { fetchImpl = fetch, baseUrl, extra } = {}) {
  try {
    const claim = await db.prepare("INSERT OR IGNORE INTO order_alerts (order_id, alert_type, created_at) VALUES (?,?,?)").bind(orderId, type, nowIso()).run();
    if (!((claim.meta && claim.meta.changes) > 0)) return { skipped: "duplicate", sent: [], failed: [] };
    const channels = enabledChannels(env);
    if (!channels.length) {
      await addEvent(db, orderId, "alert_skipped", type + ": no alert channel is set up (RESEND_API_KEY or ALERT_WEBHOOK_URL).");
      return { skipped: "no_channels", sent: [], failed: [] };
    }
    const order = await getOrderById(db, orderId);
    if (!order) return { skipped: "no_order", sent: [], failed: [] };
    const alert = buildAlert(order, await getItems(db, orderId), type, { baseUrl: baseUrl || env.SITE_URL || "", extra });
    const sent = []; const failed = [];
    for (const ch of channels) {
      try {
        if (ch === "email") await sendEmail(env, alert, fetchImpl); else await sendWebhook(env, alert, fetchImpl);
        sent.push(ch);
        await addEvent(db, orderId, "alert_sent", type + " via " + ch);
      } catch (e) {
        failed.push(ch);
        await addEvent(db, orderId, "alert_failed", type + " via " + ch + ": " + ((e && e.message) || "error"));
      }
    }
    return { sent, failed };
  } catch (e) {
    console.error("notifyOrder failed:", e && e.message);
    try { await addEvent(db, orderId, "alert_failed", type + ": " + ((e && e.message) || "error")); } catch { /* */ }
    return { sent: [], failed: ["internal"] };
  }
}
