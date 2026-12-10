/**
 * Minimal CJ Dropshipping Open API v2 client (https://developers.cjdropshipping.com).
 * - Auth: POST /authentication/getAccessToken with your API key -> access token (valid ~180 days).
 *   The token is cached in tools/dropship/work/.cj-token.json (gitignored).
 * - CJ allows about 1 request per second, so calls are spaced out automatically.
 */
import fs from "node:fs";
import path from "node:path";
import { WORK } from "./paths.mjs";

export const CJ_BASE = "https://developers.cjdropshipping.com/api2.0/v1";
const TOKEN_FILE = path.join(WORK, ".cj-token.json");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class CjClient {
  constructor({ apiKey, fetchImpl = fetch, minIntervalMs = 1100, tokenFile = TOKEN_FILE, log = () => {} } = {}) {
    if (!apiKey) throw new Error("CJ_API_KEY is missing");
    this.apiKey = apiKey;
    this.fetch = fetchImpl;
    this.minIntervalMs = minIntervalMs;
    this.tokenFile = tokenFile;
    this.log = log;
    this.last = 0;
    this.token = null;
  }

  async throttle() {
    const wait = this.last + this.minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.last = Date.now();
  }

  readCachedToken() {
    try {
      const t = JSON.parse(fs.readFileSync(this.tokenFile, "utf8"));
      const keyTag = this.apiKey.slice(-6);
      if (t.keyTag === keyTag && t.accessToken && Date.parse(t.expires) - 86400000 > Date.now()) return t.accessToken;
    } catch { /* no cache */ }
    return null;
  }

  async getToken() {
    if (this.token) return this.token;
    const cached = this.readCachedToken();
    if (cached) return (this.token = cached);
    await this.throttle();
    const res = await this.fetch(CJ_BASE + "/authentication/getAccessToken", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey: this.apiKey }),
    });
    const body = await res.json();
    if (!body.result || !body.data || !body.data.accessToken) throw new Error("CJ login failed: " + (body.message || res.status));
    this.token = body.data.accessToken;
    try {
      fs.mkdirSync(path.dirname(this.tokenFile), { recursive: true });
      fs.writeFileSync(this.tokenFile, JSON.stringify({
        keyTag: this.apiKey.slice(-6), accessToken: this.token,
        expires: body.data.accessTokenExpiryDate || new Date(Date.now() + 14 * 86400000).toISOString(),
      }));
    } catch { /* caching is optional */ }
    return this.token;
  }

  async request(method, pathName, { query, body } = {}, attempt = 0) {
    const token = await this.getToken();
    await this.throttle();
    const url = new URL(CJ_BASE + pathName);
    for (const [k, v] of Object.entries(query || {})) {
      if (v === undefined || v === null || v === "") continue;
      if (Array.isArray(v)) v.forEach((x) => url.searchParams.append(k, x)); else url.searchParams.set(k, String(v));
    }
    const res = await this.fetch(url.toString(), {
      method, headers: { "CJ-Access-Token": token, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429 && attempt < 3) { await sleep(1500 * (attempt + 1)); return this.request(method, pathName, { query, body }, attempt + 1); }
    let data;
    try { data = await res.json(); } catch { throw new Error("CJ " + pathName + " returned HTTP " + res.status); }
    if (data.code === 1600200 && attempt < 3) { await sleep(1500 * (attempt + 1)); return this.request(method, pathName, { query, body }, attempt + 1); }
    if (!data.result && data.code !== 200) {
      const e = new Error("CJ " + pathName + " failed: " + (data.message || "unknown error") + " (code " + data.code + ")");
      e.code = data.code;
      throw e;
    }
    return data.data;
  }

  /** Product List V2: keyword search. Returns the flat product list. */
  async searchProducts({ keyword, page = 1, size = 20, countryCode, categoryId, startSellPrice, endSellPrice } = {}) {
    const data = await this.request("GET", "/product/listV2", { query: { keyWord: keyword, page, size, countryCode, categoryId, startSellPrice, endSellPrice } });
    const content = (data && data.content) || [];
    return { total: (data && data.totalRecords) || 0, products: content.flatMap((c) => c.productList || []) };
  }

  /** Product details with variants. Pass one of pid, productSku, variantSku. */
  productDetail({ pid, productSku, variantSku, countryCode } = {}) {
    return this.request("GET", "/product/query", { query: { pid, productSku, variantSku, countryCode } });
  }

  /** Shipping options and prices (USD) for a list of { vid, quantity }. Read-only quote. */
  freight({ from = "CN", to = "US", zip, products }) {
    return this.request("POST", "/logistic/freightCalculate", { body: { startCountryCode: from, endCountryCode: to, zip, products } });
  }

  /** Look up an existing CJ order by CJ order id or your own order number. Returns null if none. */
  async findOrder(orderId) {
    try { return await this.request("GET", "/shopping/order/getOrderDetail", { query: { orderId } }); }
    catch (e) { if (/not\s*(be\s*)?found|not exist|no data/i.test(e.message) || e.code === 1600104 || e.code === 1603001) return null; throw e; }
  }

  /** Create an order. Only forward-orders.mjs --submit calls this, always with payType 3 (create only, no payment). */
  createOrder(payload) {
    if (payload.payType !== 3) throw new Error("Refusing to create a CJ order that would pay automatically (payType must be 3).");
    return this.request("POST", "/shopping/order/createOrderV2", { body: payload });
  }
}
