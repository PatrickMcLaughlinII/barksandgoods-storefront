/** Small helpers shared by the Pages Functions. No dependencies. */

export function json(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

export const errorJson = (status, error, message, extra = {}) => json(status, { error, message, ...extra });

/** Constant-time string comparison (no early exit), so secrets can't be guessed by timing. */
export function safeEqual(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(String(a ?? ""));
  const y = enc.encode(String(b ?? ""));
  const n = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** Read a JSON body with a size cap. Returns { ok, data } or { ok:false, response }. */
export async function readJson(request, maxBytes = 32768) {
  let text;
  try { text = await request.text(); } catch { return { ok: false, response: errorJson(400, "bad_request", "Could not read the request.") }; }
  if (text.length > maxBytes) return { ok: false, response: errorJson(413, "too_large", "Request is too large.") };
  try { return { ok: true, data: JSON.parse(text || "{}") }; }
  catch { return { ok: false, response: errorJson(400, "bad_request", "Send JSON.") }; }
}

export function bearer(request) {
  const m = (request.headers.get("Authorization") || "").match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

/** Admin check. No ADMIN_TOKEN on the server means nobody gets in. Returns a Response to send back, or null when allowed. */
export function requireAdmin(request, env) {
  if (!env || !env.ADMIN_TOKEN || String(env.ADMIN_TOKEN).length < 16) {
    return errorJson(503, "not_configured", "ADMIN_TOKEN is not set on the server (it must be at least 16 characters).");
  }
  const t = bearer(request);
  if (!t || !safeEqual(t, env.ADMIN_TOKEN)) {
    return json(401, { error: "unauthorized", message: "Admin token required." }, { "WWW-Authenticate": "Bearer" });
  }
  return null;
}

export const truthy = (v) => /^(1|true|yes|on)$/i.test(String(v ?? "").trim());

export function randomHex(bytes = 24) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function toHex(buf) {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}

/** Public base URL of the site, for links in emails and Stripe redirects. */
export function siteUrl(env, request) {
  const configured = env && env.SITE_URL ? String(env.SITE_URL).replace(/\/+$/, "") : "";
  if (configured) return configured;
  try { return new URL(request.url).origin; } catch { return ""; }
}

export const centsToDollars = (c) => (Math.round(Number(c) || 0) / 100).toFixed(2);

/** Run background work without blocking the response (context.waitUntil when available). */
export function background(ctx, promise) {
  const p = Promise.resolve(promise).catch((e) => console.error("background task failed:", e && e.message));
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(p);
  return p;
}
