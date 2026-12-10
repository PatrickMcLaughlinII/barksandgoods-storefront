/**
 * CJ Dropshipping order handoff for the custom checkout (ported from tools/dropship/lib/cj.mjs).
 *  - Access token: fetched once with CJ_API_KEY and cached in the D1 "settings" table (CJ limits token requests).
 *  - createOrderV2 with the shipping address and CJ variant ids from data/cj-variant-map.json.
 *  - CJ_AUTO_PAY=true pays from your CJ balance (payType 2). Default false: create only (payType 3), you pay in CJ.
 *  - CJ_DRY_RUN=true (or no CJ_API_KEY): nothing is sent; the would-be order is written to order_events.
 *  - Safe retries: an order is "claimed" in the database before sending, and CJ is asked first whether an
 *    order with our order number already exists, so one site order never becomes two CJ orders.
 */
import { addEvent, getOrderById, getItems, nowIso, getSetting, setSetting } from "./db.js";
import { truthy, toHex } from "./http.js";
import { notifyOrder } from "./notify.js";

export const CJ_BASE = "https://developers.cjdropshipping.com/api2.0/v1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cut = (s, n) => (s == null ? "" : String(s).trim().slice(0, n));

async function keyTag(apiKey) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(apiKey));
  return toHex(d).slice(0, 12);
}

export class CjClient {
  constructor({ apiKey, db = null, fetchImpl = fetch, minIntervalMs = 1100 } = {}) {
    if (!apiKey) throw new Error("CJ_API_KEY is missing");
    this.apiKey = apiKey; this.db = db; this.fetch = fetchImpl; this.minIntervalMs = minIntervalMs;
    this.last = 0; this.token = null; this.tokenFetches = 0;
  }
  async throttle() {
    const wait = this.last + this.minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.last = Date.now();
  }
  async getToken() {
    if (this.token) return this.token;
    const tag = await keyTag(this.apiKey);
    if (this.db) {
      try {
        const t = JSON.parse((await getSetting(this.db, "cj_token")) || "null");
        if (t && t.keyTag === tag && t.accessToken && Date.parse(t.expires) - 86400000 > Date.now()) return (this.token = t.accessToken);
      } catch { /* no cache */ }
    }
    await this.throttle();
    this.tokenFetches++;
    const res = await this.fetch(CJ_BASE + "/authentication/getAccessToken", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey: this.apiKey }),
    });
    let body = {};
    try { body = await res.json(); } catch { /* not JSON */ }
    if (!body.result || !body.data || !body.data.accessToken) throw new Error("CJ login failed: " + (body.message || ("HTTP " + res.status)));
    this.token = body.data.accessToken;
    if (this.db) {
      try {
        await setSetting(this.db, "cj_token", JSON.stringify({ keyTag: tag, accessToken: this.token,
          expires: body.data.accessTokenExpiryDate || new Date(Date.now() + 14 * 86400000).toISOString() }));
      } catch { /* caching is optional */ }
    }
    return this.token;
  }
  async request(method, pathName, { query, body } = {}, attempt = 0) {
    const token = await this.getToken();
    await this.throttle();
    const url = new URL(CJ_BASE + pathName);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    const res = await this.fetch(url.toString(), {
      method, headers: { "CJ-Access-Token": token, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429 && attempt < 2) { await sleep(1500 * (attempt + 1)); return this.request(method, pathName, { query, body }, attempt + 1); }
    let data;
    try { data = await res.json(); } catch { throw new Error("CJ " + pathName + " returned HTTP " + res.status); }
    if (data.code === 1600200 && attempt < 2) { await sleep(1500 * (attempt + 1)); return this.request(method, pathName, { query, body }, attempt + 1); }
    if (!data.result && data.code !== 200) {
      throw Object.assign(new Error("CJ " + pathName + " failed: " + (data.message || "unknown error") + " (code " + data.code + ")"), { code: data.code });
    }
    return data.data;
  }
  async findOrder(orderId) {
    try { return await this.request("GET", "/shopping/order/getOrderDetail", { query: { orderId } }); }
    catch (e) { if (/not\s*(be\s*)?found|not exist|no data/i.test(e.message) || e.code === 1600104 || e.code === 1603001) return null; throw e; }
  }
  freight({ from = "US", to = "US", zip, products }) {
    return this.request("POST", "/logistic/freightCalculate", { body: { startCountryCode: from, endCountryCode: to, zip, products } });
  }
  variantQuery(vid) { return this.request("GET", "/product/variant/queryByVid", { query: { vid } }); }
  productList(keyword, size = 5) { return this.request("GET", "/product/listV2", { query: { keyWord: keyword, page: 1, size } }); }
  createOrder(payload) {
    if (payload.payType !== 2 && payload.payType !== 3) throw new Error("payType must be 2 (pay from balance) or 3 (create only)");
    return this.request("POST", "/shopping/order/createOrderV2", { body: payload });
  }
}

/** Build the createOrderV2 payload from one of our orders (D1 rows). Returns { payload, problems }. */
export function buildCjPayload(order, items, { logisticName = "", fromCountryCode = "US", autoPay = false } = {}) {
  const problems = [];
  const products = [];
  for (const it of items) {
    if (it.cj_vid) products.push({ vid: it.cj_vid, quantity: it.quantity });
    else if (it.cj_sku) products.push({ sku: it.cj_sku, quantity: it.quantity });
    else problems.push("No CJ variant id for \"" + it.title + (it.variant_title ? " / " + it.variant_title : "") + "\" (site variant " + it.variant_id + "). Add it to data/cj-variant-map.json.");
  }
  const payload = {
    orderNumber: cut(order.order_number, 50),
    shippingCountryCode: cut(order.country || "US", 20),
    shippingCountry: order.country === "US" || !order.country ? "United States" : cut(order.country, 50),
    shippingProvince: cut(order.state, 50),
    shippingCity: cut(order.city, 50),
    shippingZip: cut(order.zip, 20),
    shippingCustomerName: cut(order.customer_name, 50),
    shippingAddress: cut(order.address1, 500),
    shippingAddress2: cut(order.address2, 500),
    shippingPhone: cut(order.phone, 20),
    email: cut(order.email, 100),
    remark: cut("Barks & Goods custom storefront order " + order.order_number, 500),
    logisticName: cut(logisticName, 50),
    fromCountryCode: cut(fromCountryCode, 20),
    payType: autoPay ? 2 : 3,
    products,
  };
  if (!products.length) problems.push("No CJ items in this order.");
  return { payload, problems };
}

export function redactPayload(p) {
  return { ...p, shippingCustomerName: p.shippingCustomerName ? p.shippingCustomerName[0] + "***" : "", shippingAddress: p.shippingAddress ? "***" : "",
    shippingAddress2: p.shippingAddress2 ? "***" : "", shippingPhone: p.shippingPhone ? "***" + p.shippingPhone.slice(-2) : "", email: p.email ? "***" : "" };
}

export const cjDryRun = (env) => truthy(env.CJ_DRY_RUN) || !env.CJ_API_KEY;
const STALE_MS = 10 * 60 * 1000;

/**
 * Send one order to CJ. Safe to call many times. Returns { ok, skipped?, dryRun?, cjOrderId?, error? }.
 * opts: { fetchImpl, ctx, baseUrl, force (admin retry: also allows status awaiting_payment if SEND_UNPAID_TO_CJ) }
 */
export async function sendOrderToCj(env, db, orderId, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const order = await getOrderById(db, orderId);
  if (!order) return { ok: false, error: "not_found" };
  const unpaidOk = truthy(env.SEND_UNPAID_TO_CJ) && order.status === "awaiting_payment";
  if (!["paid", "sent_to_supplier"].includes(order.status) && !unpaidOk) {
    return { ok: false, skipped: true, error: "not_paid", message: "Order is " + order.status + "; it goes to CJ once it's paid." };
  }
  const t = nowIso();
  const claim = await db.prepare(
    "UPDATE orders SET cj_status = 'sending', cj_attempts = cj_attempts + 1, cj_updated_at = ?, updated_at = ? " +
    "WHERE id = ? AND (cj_status IN ('none','failed','dry_run') OR (cj_status = 'sending' AND cj_updated_at < ?))"
  ).bind(t, t, orderId, new Date(Date.now() - STALE_MS).toISOString()).run();
  if (!((claim.meta && claim.meta.changes) > 0)) {
    return { ok: true, skipped: true, message: order.cj_status === "created" ? "Already sent to CJ (" + order.cj_order_id + ")." : "A send is already in progress." };
  }
  const items = await getItems(db, orderId);
  const dryRun = cjDryRun(env);
  const fail = async (message, detail) => {
    await db.prepare("UPDATE orders SET cj_status = 'failed', cj_last_error = ?, cj_updated_at = ?, updated_at = ? WHERE id = ?").bind(String(message).slice(0, 500), nowIso(), nowIso(), orderId).run();
    await addEvent(db, orderId, "cj_failed", message, detail);
    await notifyOrder(env, db, orderId, "cj_failed", { fetchImpl, baseUrl: opts.baseUrl, extra: { error: message } });
    return { ok: false, error: "cj_failed", message };
  };
  try {
    let logisticName = String(env.CJ_LOGISTIC_NAME || "");
    const fromCountryCode = String(env.CJ_FROM_COUNTRY || "US");
    const autoPay = truthy(env.CJ_AUTO_PAY);
    let { payload, problems } = buildCjPayload(order, items, { logisticName, fromCountryCode, autoPay });
    if (dryRun) {
      await db.prepare("UPDATE orders SET cj_status = 'dry_run', cj_updated_at = ?, updated_at = ? WHERE id = ?").bind(nowIso(), nowIso(), orderId).run();
      await addEvent(db, orderId, "cj_dry_run", "CJ dry run: nothing was sent to CJ" + (env.CJ_API_KEY ? " (CJ_DRY_RUN=true)." : " (no CJ_API_KEY)."), { payload: redactPayload(payload), problems });
      return { ok: true, dryRun: true, payload: redactPayload(payload), problems };
    }
    // Items that aren't CJ products (for example treats from another supplier) are NOT sent; you fulfill those yourself.
    const unmapped = problems.filter((x) => x.startsWith("No CJ variant id"));
    if (!payload.products.length) return await fail(problems.join(" "), { problems });
    const client = opts.client || new CjClient({ apiKey: env.CJ_API_KEY, db, fetchImpl, minIntervalMs: opts.minIntervalMs ?? 1100 });
    // Already there from an earlier attempt whose answer got lost? Then just record it.
    const existing = await client.findOrder(order.order_number);
    let cjOrderId = existing && (existing.orderId || existing.id);
    if (!cjOrderId) {
      if (!payload.logisticName) {
        const quote = await client.freight({ from: fromCountryCode, to: "US", zip: order.zip, products: payload.products.map((p) => ({ vid: p.vid, quantity: p.quantity })) });
        const opt = (quote || []).filter((o) => o && Number.isFinite(Number(o.logisticPrice))).sort((a, b) => Number(a.logisticPrice) - Number(b.logisticPrice))[0];
        if (!opt) return await fail("CJ gave no shipping options for this order. Set CJ_LOGISTIC_NAME or check the items in CJ.");
        payload = { ...payload, logisticName: cut(opt.logisticName, 50) };
      }
      const created = await client.createOrder(payload);
      cjOrderId = created && (created.orderId || created.id);
      if (!cjOrderId) return await fail("CJ accepted the request but returned no order id.", { response: created });
    }
    await db.prepare("UPDATE orders SET cj_status = 'created', cj_order_id = ?, cj_last_error = NULL, cj_updated_at = ?, status = CASE WHEN status = 'paid' THEN 'sent_to_supplier' ELSE status END, updated_at = ? WHERE id = ?")
      .bind(String(cjOrderId), nowIso(), nowIso(), orderId).run();
    await addEvent(db, orderId, "cj_created", existing ? "Found existing CJ order " + cjOrderId : "Created CJ order " + cjOrderId + (autoPay ? " (paid from CJ balance)" : " (pay for it in your CJ dashboard)"), { cjOrderId, payType: payload.payType, logisticName: payload.logisticName });
    if (unmapped.length) {
      const msg = unmapped.length + " item(s) in this order are not CJ products and were NOT sent to CJ. Fulfill them yourself: " + unmapped.join(" ");
      await addEvent(db, orderId, "non_cj_items", msg);
      await notifyOrder(env, db, orderId, "cj_failed", { fetchImpl, baseUrl: opts.baseUrl, extra: { error: msg } });
    }
    return { ok: true, cjOrderId: String(cjOrderId), unmapped: unmapped.length };
  } catch (e) {
    return await fail((e && e.message) || "CJ error");
  }
}

const trackUrl = (num, url) => url || ("https://t.17track.net/en#nums=" + encodeURIComponent(num));

/** Pull tracking from CJ for orders that were sent. Returns { ok, checked, updated, errors }. */
export async function syncTracking(env, db, { fetchImpl = fetch, limit = 25, client, minIntervalMs } = {}) {
  if (!env.CJ_API_KEY && !client) return { ok: false, error: "cj_not_configured", message: "CJ_API_KEY is not set." };
  const r = await db.prepare("SELECT * FROM orders WHERE cj_order_id IS NOT NULL AND status IN ('sent_to_supplier','shipped','paid','awaiting_payment') AND delivered_at IS NULL ORDER BY id LIMIT ?").bind(limit).all();
  const rows = r.results || [];
  const c = client || new CjClient({ apiKey: env.CJ_API_KEY, db, fetchImpl, minIntervalMs: minIntervalMs ?? 1100 });
  let updated = 0; const errors = [];
  for (const o of rows) {
    try {
      const d = await c.findOrder(o.cj_order_id);
      if (!d) continue;
      const num = d.trackNumber || d.trackingNumber || "";
      const cjStatus = String(d.orderStatus || "").toUpperCase();
      const delivered = cjStatus === "DELIVERED";
      if (num && (num !== o.tracking_number || (delivered && !o.delivered_at))) {
        const t = nowIso();
        await db.prepare("UPDATE orders SET tracking_number = ?, tracking_carrier = ?, tracking_url = ?, status = ?, shipped_at = COALESCE(shipped_at, ?), delivered_at = ?, updated_at = ? WHERE id = ?")
          .bind(num, d.logisticName || null, trackUrl(num, d.trackingUrl), delivered ? "delivered" : "shipped", t, delivered ? t : null, t, o.id).run();
        await addEvent(db, o.id, delivered ? "delivered" : "shipped", "Tracking " + num + (d.logisticName ? " (" + d.logisticName + ")" : ""), { cjStatus });
        updated++;
      }
    } catch (e) { errors.push(o.order_number + ": " + e.message); }
  }
  return { ok: true, checked: rows.length, updated, errors };
}
