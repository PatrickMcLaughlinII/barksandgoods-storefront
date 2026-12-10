/**
 * Admin API (Authorization: Bearer <ADMIN_TOKEN>). Used by admin.html.
 *   GET  /api/admin/orders?status=awaiting_payment    list orders
 *   GET  /api/admin/orders.csv                        download the order log
 *   GET  /api/admin/orders/BG-10001                   one order with items and history
 *   POST /api/admin/orders/BG-10001/mark-paid         mark paid (then it goes to CJ)
 *   POST /api/admin/orders/BG-10001/retry-cj          send to CJ again (never makes a duplicate)
 *   POST /api/admin/sync-tracking                     pull tracking from CJ
 *   GET  /api/admin/status                            which features are switched on (no secrets)
 */
import { requireAdmin, json, errorJson, siteUrl, centsToDollars } from "../../lib/http.js";
import { listOrders, adminOrderDetail, adminMarkPaid, adminRetryCj, adminOrdersCsv, normalizeOrderNumber, syncTracking, cjDryRun } from "../../lib/orders.js";
import { enabledMethods } from "../../lib/payments.js";
import { enabledChannels } from "../../lib/notify.js";
import { truthy } from "../../lib/http.js";

const STATUSES = new Set(["pending_payment", "awaiting_payment", "paid", "sent_to_supplier", "shipped", "delivered", "cancelled"]);

export async function handleAdmin(request, env = {}, ctx = {}, { fetchImpl = fetch } = {}) {
  const denied = requireAdmin(request, env);
  if (denied) return denied;
  if (!env.DB) return errorJson(503, "not_configured", "The order database is not connected.");
  const db = env.DB;
  const url = new URL(request.url);
  const parts = url.pathname.replace(/^\/api\/admin\/?/, "").split("/").filter(Boolean);
  const m = request.method.toUpperCase();
  const base = siteUrl(env, request);

  if (m === "GET" && parts[0] === "status" && parts.length === 1) {
    return json(200, { paymentMethods: enabledMethods(env), stripe: !!env.STRIPE_SECRET_KEY, stripeWebhook: !!env.STRIPE_WEBHOOK_SECRET,
      cj: { keySet: !!env.CJ_API_KEY, dryRun: cjDryRun(env), autoPay: truthy(env.CJ_AUTO_PAY), sendUnpaid: truthy(env.SEND_UNPAID_TO_CJ) },
      alerts: enabledChannels(env) });
  }
  if (m === "GET" && parts[0] === "orders.csv" && parts.length === 1) {
    const csv = await adminOrdersCsv(db);
    return new Response("\uFEFF" + csv, { status: 200, headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": "attachment; filename=\"barksandgoods-orders.csv\"", "Cache-Control": "no-store" } });
  }
  if (m === "GET" && parts[0] === "orders" && parts.length === 1) {
    const status = url.searchParams.get("status");
    if (status && !STATUSES.has(status)) return errorJson(400, "bad_status", "Unknown status filter.");
    const rows = await listOrders(db, { status, limit: url.searchParams.get("limit") || 200 });
    return json(200, { orders: rows.map((o) => ({ orderNumber: o.order_number, createdAt: o.created_at, status: o.status, paymentMethod: o.payment_method,
      total: centsToDollars(o.total_cents), customer: o.customer_name, email: o.email, cjStatus: o.cj_status, cjOrderId: o.cj_order_id, cjLastError: o.cj_last_error,
      tracking: o.tracking_number })) });
  }
  if (m === "POST" && parts[0] === "sync-tracking" && parts.length === 1) {
    const r = await syncTracking(env, db, { fetchImpl });
    return json(r.ok ? 200 : 503, r);
  }
  if (parts[0] === "orders" && parts.length >= 2) {
    const num = normalizeOrderNumber(parts[1]);
    if (!num) return errorJson(400, "bad_order_number", "Order numbers look like BG-10001.");
    if (m === "GET" && parts.length === 2) {
      const d = await adminOrderDetail(db, num);
      return d ? json(200, d) : errorJson(404, "not_found", "No such order.");
    }
    if (m === "POST" && parts[2] === "mark-paid") { const r = await adminMarkPaid(env, db, num, { fetchImpl, baseUrl: base, ctx }); return json(r.status, r.body); }
    if (m === "POST" && parts[2] === "retry-cj") { const r = await adminRetryCj(env, db, num, { fetchImpl, baseUrl: base }); return json(r.status, r.body); }
  }
  return errorJson(404, "not_found", "Unknown admin route.");
}
export const onRequest = (context) => handleAdmin(context.request, context.env || {}, context);
