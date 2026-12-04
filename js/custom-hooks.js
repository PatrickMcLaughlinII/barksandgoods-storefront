/**
 * Barks & Goods — your own tracking / marketing hooks
 * ------------------------------------------------------------------
 * This file is loaded right after shopify-hooks.js, so
 * window.BarksAndGoodsHooks is ready to use here.
 *
 * GOOD NEWS: if you paste the official Google Analytics 4 (gtag.js),
 * Meta Pixel (fbq), TikTok Pixel (ttq) or Klaviyo snippet into the
 * <head> of index.html, the standard ecommerce events (view_item,
 * add_to_cart, begin_checkout, search, sign_up) are sent to them
 * AUTOMATICALLY. You don't need to write anything here for that.
 *
 * Use this file only for custom behaviour. Every hook receives a
 * payload like:
 *   { currency: "USD", value: 55.91,
 *     items: [{ variantId, handle, title, variantTitle, category, price, quantity }] }
 *
 * Examples (remove the // to turn one on):
 */

// BarksAndGoodsHooks.onAddToCart((e) => console.log("Added to cart:", e.items[0].title, e.value));
// BarksAndGoodsHooks.onRemoveFromCart((e) => console.log("Removed:", e.items));
// BarksAndGoodsHooks.onCheckoutStart((e) => console.log("Checkout started via", e.mode, "for", e.value));
// BarksAndGoodsHooks.onProductView((e) => console.log("Viewed:", e.items[0].title));
// BarksAndGoodsHooks.onSearch((e) => console.log("Searched for:", e.query, "-", e.resultCount, "results"));
// BarksAndGoodsHooks.onNewsletterSignup((e) => console.log("New subscriber"));
// BarksAndGoodsHooks.onError((e) => console.warn("Store problem:", e));
