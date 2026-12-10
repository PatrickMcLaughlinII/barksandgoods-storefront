/**
 * Barks & Goods - order status for Jarvis (Cloudflare Pages Function).
 *
 * Route:  POST /api/order-status   (GET with ?orderNumber=&email= also works)
 * Auth:   Authorization: Bearer <JARVIS_API_KEY>
 * Body:   { "orderNumber": "1001", "email": "customer@example.com" }
 *
 * Looks the order up in Shopify (read-only Admin GraphQL) and returns ONLY status
 * fields: payment status, fulfillment status and tracking. It never returns the
 * customer's name, address, phone, email or what they bought.
 *
 * Environment variables (Cloudflare Pages > Settings > Variables and Secrets; mark them as secrets):
 *   JARVIS_API_KEY          required. Long random string Jarvis sends as a Bearer token.
 *   SHOPIFY_STORE_DOMAIN    optional, default hgbdzb-sn.myshopify.com
 *   SHOPIFY_ADMIN_TOKEN     an Admin API access token (shpat_...) with read_orders, OR
 *   SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET   a Dev Dashboard app (token is fetched and cached; tokens last 24h)
 *   SHOPIFY_API_VERSION     optional, default 2026-10
 *   JARVIS_ALLOWED_ORIGIN   optional CORS origin, default "*" (safe: the key is still required)
 *
 * The same handler runs on Render via server/render-server.mjs.
 *
 * CUSTOM CHECKOUT ORDERS (BG-10001 style, stored in the D1 database "DB"):
 *  - Public mode (no Authorization header, DB connected): the order-status page sends
 *    { orderNumber, email }. Both must match; otherwise the same generic "not found" answer.
 *    Returns status, items (names and quantities only) and tracking. Never the address or phone.
 *  - Jarvis mode (Bearer JARVIS_API_KEY): BG- numbers are read from D1, other numbers from Shopify.
 */
import { lookupPublicStatus } from "../lib/orders.js";

const DEFAULT_STORE = "hgbdzb-sn.myshopify.com";
const DEFAULT_VERSION = "2026-10";

export const ORDER_STATUS_QUERY = `query OrderStatus($q: String!) {
  orders(first: 5, query: $q) {
    nodes {
      name email createdAt cancelledAt
      displayFinancialStatus displayFulfillmentStatus
      fulfillments(first: 10) {
        status displayStatus updatedAt estimatedDeliveryAt deliveredAt
        trackingInfo(first: 5) { company number url }
      }
    }
  }
}`;

let cachedToken = null; // { key, token, expiresAt } for the client-credentials flow

/** Test helper: forget the cached Shopify token. */
export function _resetTokenCache() { cachedToken = null; }

function corsHeaders(env) {
  return {
    "Access-Control-Allow-Origin": env.JARVIS_ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}

function json(status, body, env) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...corsHeaders(env),
    },
  });
}

/** Constant-time string comparison, so the key can't be guessed by timing. */
function safeEqual(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(String(a));
  const y = enc.encode(String(b));
  const n = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export function normalizeOrderNumber(raw) {
  const s = String(raw ?? "").trim().replace(/^#/, "");
  return /^[A-Za-z0-9-]{1,32}$/.test(s) ? s : null;
}

export function normalizeEmail(raw) {
  const s = String(raw ?? "").trim().toLowerCase();
  return s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
}

async function getAdminToken(env, fetchImpl, shop) {
  if (env.SHOPIFY_ADMIN_TOKEN) return env.SHOPIFY_ADMIN_TOKEN;
  if (!env.SHOPIFY_CLIENT_ID || !env.SHOPIFY_CLIENT_SECRET) return null;
  const key = shop + "|" + env.SHOPIFY_CLIENT_ID;
  if (cachedToken && cachedToken.key === key && cachedToken.expiresAt - 60000 > Date.now()) return cachedToken.token;
  const res = await fetchImpl("https://" + shop + "/admin/oauth/access_token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: env.SHOPIFY_CLIENT_ID,
      client_secret: env.SHOPIFY_CLIENT_SECRET,
    }).toString(),
  });
  if (!res.ok) throw new Error("token request failed: " + res.status);
  const data = await res.json();
  cachedToken = { key, token: data.access_token, expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000 };
  return cachedToken.token;
}

/** Keep only status fields. Nothing personal leaves this function. */
export function toStatus(order) {
  return {
    orderNumber: order.name,
    placedAt: order.createdAt,
    cancelled: !!order.cancelledAt,
    financialStatus: order.displayFinancialStatus || null,
    fulfillmentStatus: order.displayFulfillmentStatus || null,
    shipments: (order.fulfillments || []).map((f) => ({
      status: f.displayStatus || f.status || null,
      updatedAt: f.updatedAt || null,
      estimatedDeliveryAt: f.estimatedDeliveryAt || null,
      deliveredAt: f.deliveredAt || null,
      tracking: (f.trackingInfo || []).map((t) => ({ carrier: t.company || null, number: t.number || null, url: t.url || null })),
    })),
  };
}

/**
 * Platform-neutral handler. Takes a standard Request and returns a Response.
 * fetchImpl is injectable for tests.
 */
export async function handleOrderStatus(request, env = {}, fetchImpl = fetch) {
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(env) });
  if (method !== "GET" && method !== "POST") return json(405, { error: "method_not_allowed" }, env);

  const isBg = (n) => /^BG-\d+$/i.test(String(n || "").trim().replace(/^#/, ""));
  const readInput = async () => {
    if (method === "POST") { try { return { ok: true, input: await request.json() }; } catch { return { ok: false }; } }
    const u = new URL(request.url);
    return { ok: true, input: { orderNumber: u.searchParams.get("orderNumber") || u.searchParams.get("order"), email: u.searchParams.get("email") } };
  };

  // Public mode for the customer order-status page (custom checkout orders only).
  if (!request.headers.get("Authorization") && env.DB) {
    const r = await readInput();
    if (!r.ok) return json(400, { error: "bad_request", message: "Send JSON: {\"orderNumber\":\"BG-10001\",\"email\":\"...\"}" }, env);
    const out = await lookupPublicStatus(env.DB, r.input && r.input.orderNumber, r.input && r.input.email);
    return json(out.status, out.body, env);
  }

  if (!env.JARVIS_API_KEY) return json(503, { error: "not_configured", message: "JARVIS_API_KEY is not set on the server." }, env);
  const auth = request.headers.get("Authorization") || "";
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m || !safeEqual(m[1].trim(), env.JARVIS_API_KEY)) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "WWW-Authenticate": "Bearer", ...corsHeaders(env) },
    });
  }

  let input = {};
  if (method === "POST") {
    try { input = await request.json(); } catch { return json(400, { error: "bad_request", message: "Send JSON: {\"orderNumber\":\"1001\",\"email\":\"...\"}" }, env); }
  } else {
    const u = new URL(request.url);
    input = { orderNumber: u.searchParams.get("orderNumber") || u.searchParams.get("order"), email: u.searchParams.get("email") };
  }
  const orderNumber = normalizeOrderNumber(input && input.orderNumber);
  const email = normalizeEmail(input && input.email);
  if (!orderNumber || !email) return json(400, { error: "bad_request", message: "orderNumber and a valid email are both required." }, env);

  // Custom checkout order: answer from our own database.
  if (isBg(orderNumber) && env.DB) {
    const out = await lookupPublicStatus(env.DB, orderNumber, email);
    return json(out.status, out.body, env);
  }

  const shop = env.SHOPIFY_STORE_DOMAIN || DEFAULT_STORE;
  const version = env.SHOPIFY_API_VERSION || DEFAULT_VERSION;
  try {
    const token = await getAdminToken(env, fetchImpl, shop);
    if (!token) return json(503, { error: "not_configured", message: "Shopify credentials are not set on the server." }, env);
    const res = await fetchImpl("https://" + shop + "/admin/api/" + version + "/graphql.json", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
      body: JSON.stringify({ query: ORDER_STATUS_QUERY, variables: { q: "name:#" + orderNumber } }),
    });
    if (!res.ok) throw new Error("shopify http " + res.status);
    const data = await res.json();
    if (data.errors) throw new Error("shopify graphql error");
    const nodes = (data.data && data.data.orders && data.data.orders.nodes) || [];
    const match = nodes.find((o) =>
      String(o.name || "").replace(/^#/, "").toLowerCase() === orderNumber.toLowerCase() &&
      String(o.email || "").trim().toLowerCase() === email);
    // Same answer for "no such order" and "wrong email", so the endpoint can't be used to probe emails.
    if (!match) return json(404, { error: "not_found", message: "No order matches that order number and email." }, env);
    return json(200, toStatus(match), env);
  } catch (err) {
    console.error("order-status failed:", err && err.message);
    return json(502, { error: "upstream_error", message: "Could not reach the store right now. Try again shortly." }, env);
  }
}

/** Cloudflare Pages Functions entry point. */
export async function onRequest(context) {
  return handleOrderStatus(context.request, context.env || {});
}
