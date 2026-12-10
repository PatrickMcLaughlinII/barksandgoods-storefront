/**
 * POST /api/sync-tracking  (Authorization: Bearer <ADMIN_TOKEN>)
 * Asks CJ for tracking numbers of orders that were sent, and marks them shipped / delivered.
 * The admin page's "Sync tracking" button calls this. Later a scheduled job (for example a free
 * Cloudflare Worker cron, or any uptime/cron service) can call it every few hours with the token.
 */
import { requireAdmin, json, errorJson } from "../lib/http.js";
import { syncTracking } from "../lib/cj.js";

export async function handleSyncTracking(request, env = {}, { fetchImpl = fetch } = {}) {
  const denied = requireAdmin(request, env);
  if (denied) return denied;
  if (request.method !== "POST") return errorJson(405, "method_not_allowed", "Use POST.");
  if (!env.DB) return errorJson(503, "not_configured", "The order database is not connected.");
  const r = await syncTracking(env, env.DB, { fetchImpl });
  return json(r.ok ? 200 : 503, r);
}
export const onRequest = (context) => handleSyncTracking(context.request, context.env || {});
