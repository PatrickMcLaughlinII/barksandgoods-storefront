/**
 * Read-only Shopify Admin GraphQL helper for the dropship tools.
 * Credentials come from env vars (never from code):
 *   SHOPIFY_STORE_DOMAIN (default hgbdzb-sn.myshopify.com)
 *   SHOPIFY_ADMIN_TOKEN  or  SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET (Dev Dashboard app, client-credentials grant)
 *   SHOPIFY_API_VERSION  (default 2026-10)
 * Only queries are sent. These tools never call Shopify mutations.
 */
export function shopifyConfig(env = process.env) {
  return {
    shop: env.SHOPIFY_STORE_DOMAIN || "hgbdzb-sn.myshopify.com",
    version: env.SHOPIFY_API_VERSION || "2026-10",
    token: env.SHOPIFY_ADMIN_TOKEN || "",
    clientId: env.SHOPIFY_CLIENT_ID || "",
    clientSecret: env.SHOPIFY_CLIENT_SECRET || "",
  };
}

export function hasShopifyCredentials(env = process.env) {
  const c = shopifyConfig(env);
  return !!(c.token || (c.clientId && c.clientSecret));
}

export class ShopifyAdmin {
  constructor({ env = process.env, fetchImpl = fetch } = {}) {
    this.cfg = shopifyConfig(env);
    this.fetch = fetchImpl;
    this.token = this.cfg.token || null;
  }

  async getToken() {
    if (this.token) return this.token;
    if (!this.cfg.clientId || !this.cfg.clientSecret) throw new Error("Set SHOPIFY_ADMIN_TOKEN, or SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET, in .env");
    const res = await this.fetch("https://" + this.cfg.shop + "/admin/oauth/access_token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: this.cfg.clientId, client_secret: this.cfg.clientSecret }).toString(),
    });
    if (!res.ok) throw new Error("Shopify token request failed: HTTP " + res.status);
    this.token = (await res.json()).access_token;
    return this.token;
  }

  async query(query, variables = {}) {
    if (/^\s*mutation\b/.test(query)) throw new Error("These tools are read-only: mutations are not allowed.");
    const res = await this.fetch("https://" + this.cfg.shop + "/admin/api/" + this.cfg.version + "/graphql.json", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": await this.getToken() },
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new Error("Shopify Admin API HTTP " + res.status);
    const body = await res.json();
    if (body.errors) throw new Error("Shopify Admin API error: " + JSON.stringify(body.errors).slice(0, 300));
    return body.data;
  }
}
