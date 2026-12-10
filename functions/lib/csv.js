/** CSV order log, shared by /api/admin/orders.csv and tools/export-orders.mjs. */
import { chicagoTime } from "./notify.js";

/** One query that returns one row per order, with its items joined into one text column. */
export const ORDER_LOG_SQL =
  "SELECT o.order_number, o.created_at, o.status, o.payment_method, o.subtotal_cents, o.shipping_cents, o.total_cents, o.shipping_method, " +
  "o.customer_name, o.email, o.phone, o.address1, o.address2, o.city, o.state, o.zip, o.country, o.paid_at, o.paid_via, " +
  "o.cj_status, o.cj_order_id, o.tracking_number, o.tracking_carrier, " +
  "(SELECT group_concat(i.title || COALESCE(' (' || i.variant_title || ')', '') || ' x' || i.quantity || ' @ ' || CAST(ROUND(i.unit_price_cents / 100.0, 2) AS TEXT), ' | ') FROM order_items i WHERE i.order_id = o.id) AS items " +
  "FROM orders o ORDER BY o.id";

export const CSV_COLUMNS = [
  ["order_number", "Order"], ["created_chicago", "Placed (Central Time)"], ["status", "Status"], ["payment_method", "Payment method"],
  ["items", "Items"], ["subtotal", "Subtotal"], ["shipping", "Shipping"], ["total", "Total"], ["shipping_method", "Shipping method"],
  ["customer_name", "Customer"], ["email", "Email"], ["phone", "Phone"], ["address1", "Address 1"], ["address2", "Address 2"],
  ["city", "City"], ["state", "State"], ["zip", "ZIP"], ["country", "Country"], ["paid_at", "Paid at (UTC)"], ["paid_via", "Paid via"],
  ["cj_status", "CJ status"], ["cj_order_id", "CJ order id"], ["tracking_number", "Tracking"], ["tracking_carrier", "Carrier"],
];

/** Escape one cell. Also stops spreadsheet formula injection (=, +, -, @ at the start). */
export function csvCell(v) {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? "\"" + s.replace(/"/g, "\"\"") + "\"" : s;
}

const money = (c) => (c === null || c === undefined ? "" : (Number(c) / 100).toFixed(2));

export function logRow(r) {
  return { ...r, created_chicago: chicagoTime(r.created_at), subtotal: money(r.subtotal_cents), shipping: money(r.shipping_cents), total: money(r.total_cents) };
}

export function ordersToCsv(rows, { header = true } = {}) {
  const out = [];
  if (header) out.push(CSV_COLUMNS.map(([, h]) => csvCell(h)).join(","));
  for (const r of rows) { const x = logRow(r); out.push(CSV_COLUMNS.map(([k]) => csvCell(x[k])).join(",")); }
  return out.join("\r\n") + "\r\n";
}
