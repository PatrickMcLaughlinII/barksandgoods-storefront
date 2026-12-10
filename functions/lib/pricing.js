/**
 * Server-side pricing. The browser only tells us WHICH variants and HOW MANY.
 * Every price comes from the server catalog (functions/lib/catalog-data.js, built from api/products.json).
 */
import { VARIANTS, CJ_MAP } from "./catalog-data.js";

/* ---- Shipping rates. Keep these the same as your Shopify shipping settings ---- */
export const SHIPPING = {
  freeThresholdCents: 7000,   // free standard shipping at $70+ (matches freeShippingThreshold in js/shopify-config.js)
  standardCents: 800,         // $8.00 standard
  expressCents: 1500,         // $15.00 express
};
export const MAX_LINES = 50;
export const MAX_QTY = 99;

/** Look up one variant. Returns null if unknown. */
export function lookupVariant(variantId, catalog = VARIANTS, cjMap = CJ_MAP) {
  const key = String(variantId);
  const v = catalog[key];
  if (!v) return null;
  const [handle, title, variantTitle, priceCents, available, productId] = v;
  const cj = cjMap[key] || {};
  return { variantId: key, handle, title, variantTitle, priceCents, available: !!available, productId: String(productId), cjVid: cj.vid || "", cjSku: cj.sku || "" };
}

export function shippingFor(method, subtotalCents) {
  if (method === "express") return SHIPPING.expressCents;
  return subtotalCents >= SHIPPING.freeThresholdCents ? 0 : SHIPPING.standardCents;
}

/**
 * Recompute a cart. items: [{ variantId, quantity, price? }].
 * If the browser sends a price and it doesn't match ours, we refuse (price_mismatch) instead of guessing.
 * Returns { ok:true, lines, subtotalCents, shippingCents, totalCents } or { ok:false, error, message }.
 */
export function priceCart(items, shippingMethod = "standard", { catalog = VARIANTS, cjMap = CJ_MAP } = {}) {
  if (!Array.isArray(items) || items.length === 0) return { ok: false, error: "empty_cart", message: "Your cart is empty." };
  if (items.length > MAX_LINES) return { ok: false, error: "too_many_items", message: "Too many different items in one order." };
  if (!["standard", "express"].includes(shippingMethod)) return { ok: false, error: "bad_shipping", message: "Pick a shipping method." };
  const merged = new Map();
  for (const it of items) {
    const id = String(it && it.variantId || "");
    const qty = Number(it && it.quantity);
    if (!/^\d{1,20}$/.test(id)) return { ok: false, error: "bad_item", message: "Unknown item in cart." };
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) return { ok: false, error: "bad_quantity", message: "Quantities must be between 1 and " + MAX_QTY + "." };
    const v = lookupVariant(id, catalog, cjMap);
    if (!v) return { ok: false, error: "unknown_item", message: "An item in your cart is no longer sold. Please remove it." };
    if (!v.available) return { ok: false, error: "sold_out", message: "\"" + v.title + "\" is sold out. Please remove it." };
    if (it.price !== undefined && it.price !== null) {
      const clientCents = Math.round(Number(it.price) * 100);
      if (!Number.isFinite(clientCents) || clientCents !== v.priceCents) {
        return { ok: false, error: "price_mismatch", message: "A price in your cart changed. Please refresh the page and check your cart." };
      }
    }
    const prev = merged.get(id);
    merged.set(id, { v, quantity: Math.min(MAX_QTY, (prev ? prev.quantity : 0) + qty) });
  }
  const lines = [...merged.values()].map(({ v, quantity }) => ({
    variantId: v.variantId, productId: v.productId, handle: v.handle, title: v.title, variantTitle: v.variantTitle,
    unitPriceCents: v.priceCents, quantity, lineTotalCents: v.priceCents * quantity, cjVid: v.cjVid, cjSku: v.cjSku,
  }));
  const subtotalCents = lines.reduce((s, l) => s + l.lineTotalCents, 0);
  const shippingCents = shippingFor(shippingMethod, subtotalCents);
  return { ok: true, lines, subtotalCents, shippingCents, totalCents: subtotalCents + shippingCents };
}
