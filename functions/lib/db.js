/** Order database helpers (Cloudflare D1). See db/schema.sql. */

export const nowIso = () => new Date().toISOString();

export const STATUS_LABELS = {
  pending_payment: "Waiting for card payment",
  awaiting_payment: "Awaiting payment",
  paid: "Paid",
  sent_to_supplier: "Sent to supplier",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export function orderNumberFor(id) { return "BG-" + (10000 + Number(id)); }

/** Insert an order and its items. Returns { id, orderNumber }. */
export async function insertOrder(db, o, items) {
  const t = nowIso();
  const row = await db.prepare(
    "INSERT INTO orders (access_token, status, payment_method, currency, subtotal_cents, shipping_cents, total_cents, shipping_method, " +
    "email, customer_name, phone, address1, address2, city, state, zip, country, note, created_at, updated_at) " +
    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id"
  ).bind(o.accessToken, o.status, o.paymentMethod, o.currency || "USD", o.subtotalCents, o.shippingCents, o.totalCents, o.shippingMethod,
    o.email, o.name, o.phone || null, o.address1, o.address2 || null, o.city, o.state, o.zip, o.country || "US", o.note || null, t, t).first();
  const id = row.id;
  const orderNumber = orderNumberFor(id);
  const stmts = [db.prepare("UPDATE orders SET order_number = ? WHERE id = ?").bind(orderNumber, id)];
  for (const it of items) {
    stmts.push(db.prepare(
      "INSERT INTO order_items (order_id, variant_id, product_id, handle, title, variant_title, unit_price_cents, quantity, line_total_cents, cj_vid, cj_sku) VALUES (?,?,?,?,?,?,?,?,?,?,?)"
    ).bind(id, it.variantId, it.productId || null, it.handle || null, it.title, it.variantTitle || null, it.unitPriceCents, it.quantity, it.lineTotalCents, it.cjVid || null, it.cjSku || null));
  }
  await db.batch(stmts);
  return { id, orderNumber };
}

export async function addEvent(db, orderId, type, message, detail) {
  try {
    await db.prepare("INSERT INTO order_events (order_id, type, message, detail, created_at) VALUES (?,?,?,?,?)")
      .bind(orderId, type, message ? String(message).slice(0, 1000) : null, detail === undefined ? null : JSON.stringify(detail).slice(0, 8000), nowIso()).run();
  } catch (e) { console.error("addEvent failed:", e && e.message); }
}

export const getOrderById = (db, id) => db.prepare("SELECT * FROM orders WHERE id = ?").bind(id).first();
export const getOrderByNumber = (db, num) => db.prepare("SELECT * FROM orders WHERE order_number = ?").bind(String(num || "").toUpperCase()).first();
export async function getItems(db, orderId) {
  const r = await db.prepare("SELECT * FROM order_items WHERE order_id = ? ORDER BY id").bind(orderId).all();
  return r.results || [];
}
export async function getEvents(db, orderId) {
  const r = await db.prepare("SELECT type, message, detail, created_at FROM order_events WHERE order_id = ? ORDER BY id").bind(orderId).all();
  return r.results || [];
}

/**
 * Mark an order paid. Idempotent: only an order still waiting for payment changes,
 * so a repeated Stripe webhook or a double click does nothing the second time.
 * Returns true if this call changed it.
 */
export async function markPaid(db, orderId, via, extra = {}) {
  const t = nowIso();
  const r = await db.prepare(
    "UPDATE orders SET status = 'paid', paid_at = ?, paid_via = ?, stripe_payment_intent = COALESCE(?, stripe_payment_intent), updated_at = ? " +
    "WHERE id = ? AND status IN ('pending_payment','awaiting_payment')"
  ).bind(t, via, extra.paymentIntent || null, t, orderId).run();
  return ((r.meta && r.meta.changes) || 0) > 0;
}

export async function setStatus(db, orderId, status, fromStatuses) {
  const t = nowIso();
  const where = fromStatuses && fromStatuses.length ? " AND status IN (" + fromStatuses.map(() => "?").join(",") + ")" : "";
  const r = await db.prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?" + where).bind(status, t, orderId, ...(fromStatuses || [])).run();
  return ((r.meta && r.meta.changes) || 0) > 0;
}

export async function listOrders(db, { status, limit = 100, offset = 0 } = {}) {
  limit = Math.max(1, Math.min(500, Number(limit) || 100));
  offset = Math.max(0, Number(offset) || 0);
  const r = status
    ? await db.prepare("SELECT * FROM orders WHERE status = ? ORDER BY id DESC LIMIT ? OFFSET ?").bind(status, limit, offset).all()
    : await db.prepare("SELECT * FROM orders ORDER BY id DESC LIMIT ? OFFSET ?").bind(limit, offset).all();
  return r.results || [];
}

export async function getSetting(db, key) {
  const r = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
  return r ? r.value : null;
}
export async function setSetting(db, key, value) {
  await db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(key, value, nowIso()).run();
}
