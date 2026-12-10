/**
 * Barks & Goods — Shopify selling hooks
 * ------------------------------------------------------------------
 * Framework-free commerce layer for the custom storefront.
 *
 *  window.BarksAndGoodsHooks  -> event hooks for analytics / pixels
 *  window.BarksAndGoodsShop   -> catalog, cart, checkout, live refresh
 *
 * Two checkout modes, chosen automatically:
 *  1. Zero-config (default): the cart lives in localStorage and checkout
 *     opens a Shopify cart permalink, e.g.
 *       https://hgbdzb-sn.myshopify.com/cart/123:2,456:1?ref=custom_storefront
 *     Shopify builds a fresh cart with those exact variants and sends
 *     the shopper to the real Shopify checkout.
 *  2. Storefront API (when BNG_CONFIG.storefrontAccessToken is set):
 *     the local cart is mirrored into a real Shopify cart with
 *     cartCreate / cartLinesAdd / cartLinesUpdate / cartLinesRemove /
 *     cartNoteUpdate, prices + stock refresh live from the `products`
 *     query, and checkout uses the cart's own `checkoutUrl`.
 *     If any API call fails, checkout falls back to mode 1, so a sale
 *     is never lost.
 */
(function () {
  "use strict";

  const CONFIG = window.BNG_CONFIG || {};
  const CATALOG = window.BNG_CATALOG || { products: [], categories: [] };
  const STORAGE_KEY = "barksandgoods_cart_v1";
  const MAX_QTY = 99;
  const URL_BUDGET = 2000; // Shopify permalinks may be up to 2,048 bytes

  /* ================================================================
   * 1. Event hooks  (window.BarksAndGoodsHooks)
   * ================================================================ */
  const EVENTS = ["add_to_cart", "remove_from_cart", "cart_updated", "checkout_start",
    "product_view", "search", "newsletter_signup", "catalog_updated", "error"];
  const listeners = Object.fromEntries(EVENTS.map((e) => [e, new Set()]));

  function on(event, fn) {
    if (!listeners[event]) throw new Error(`Unknown Barks & Goods event "${event}". Use one of: ${EVENTS.join(", ")}`);
    if (typeof fn !== "function") throw new TypeError("Hook handler must be a function");
    listeners[event].add(fn);
    return () => listeners[event].delete(fn); // unsubscribe
  }

  function emit(event, payload) {
    if (CONFIG.debug) console.info(`[Barks & Goods] ${event}`, payload);
    listeners[event].forEach((fn) => {
      try { fn(payload); } catch (err) { console.error(`[Barks & Goods] "${event}" hook failed:`, err); }
    });
    try { document.dispatchEvent(new CustomEvent(`barksandgoods:${event}`, { detail: payload })); } catch (_) { /* old browsers */ }
    forwardToAnalytics(event, payload);
  }

  /**
   * Built-in forwarding to popular tools. Each one only runs if that tool's
   * official snippet is already on the page (window.gtag, window.fbq, ...),
   * so nothing is sent anywhere until you add a pixel yourself.
   */
  function forwardToAnalytics(event, p) {
    if (!p) return;
    const items = (p.items || []).map((i) => ({
      item_id: String(i.variantId), item_name: i.title, item_variant: i.variantTitle,
      item_category: i.category, price: i.price, quantity: i.quantity
    }));
    const ga = { add_to_cart: "add_to_cart", remove_from_cart: "remove_from_cart", checkout_start: "begin_checkout",
      product_view: "view_item", search: "search", newsletter_signup: "sign_up" }[event];
    const meta = { add_to_cart: "AddToCart", checkout_start: "InitiateCheckout", product_view: "ViewContent",
      search: "Search", newsletter_signup: "Lead" }[event];
    const tiktok = { add_to_cart: "AddToCart", checkout_start: "InitiateCheckout", product_view: "ViewContent",
      search: "Search", newsletter_signup: "CompleteRegistration" }[event];
    try {
      if (ga && typeof window.gtag === "function") {
        window.gtag("event", ga, event === "search" ? { search_term: p.query }
          : { currency: p.currency, value: p.value, items });
      }
      if (meta && typeof window.fbq === "function") {
        window.fbq("track", meta, event === "search" ? { search_string: p.query }
          : { currency: p.currency, value: p.value, content_type: "product", content_ids: items.map((i) => i.item_id) });
      }
      if (tiktok && window.ttq && typeof window.ttq.track === "function") {
        window.ttq.track(tiktok, event === "search" ? { query: p.query }
          : { currency: p.currency, value: p.value, contents: items.map((i) => ({ content_id: i.item_id, content_name: i.item_name, quantity: i.quantity, price: i.price })) });
      }
      if (window.klaviyo && typeof window.klaviyo.push === "function") {
        const k = { add_to_cart: "Added to Cart", checkout_start: "Started Checkout", product_view: "Viewed Product" }[event];
        if (k) window.klaviyo.push(["track", k, { value: p.value, items }]);
      }
    } catch (err) {
      console.warn("[Barks & Goods] analytics forwarder error:", err);
    }
  }

  const Hooks = {
    events: EVENTS.slice(),
    on, emit,
    onAddToCart: (fn) => on("add_to_cart", fn),
    onRemoveFromCart: (fn) => on("remove_from_cart", fn),
    onCartUpdated: (fn) => on("cart_updated", fn),
    onCheckoutStart: (fn) => on("checkout_start", fn),
    onProductView: (fn) => on("product_view", fn),
    onSearch: (fn) => on("search", fn),
    onNewsletterSignup: (fn) => on("newsletter_signup", fn),
    onCatalogUpdated: (fn) => on("catalog_updated", fn),
    onError: (fn) => on("error", fn)
  };

  /* ================================================================
   * 2. Catalog
   * ================================================================ */
  const hidden = new Set([...(CATALOG.hiddenHandles || []), ...(CONFIG.hiddenHandles || [])]);
  const products = CATALOG.products.filter((p) => !hidden.has(p.handle));
  const byHandle = new Map(products.map((p) => [p.handle, p]));
  const byVariant = new Map();
  products.forEach((p) => p.variants.forEach((v) => byVariant.set(String(v.id), { product: p, variant: v })));

  const moneyFmt = new Intl.NumberFormat(CONFIG.locale || "en-US", { style: "currency", currency: CONFIG.currency || "USD" });
  const formatMoney = (n) => moneyFmt.format(Number(n) || 0);

  function productPriceRange(p) {
    const avail = p.variants.filter((v) => v.available);
    const list = avail.length ? avail : p.variants;
    const prices = list.map((v) => v.price);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const cheapest = list.find((v) => v.price === min);
    return { min, max, compareAt: cheapest && cheapest.compareAt > min ? cheapest.compareAt : null, available: avail.length > 0 };
  }

  /** Product page on the live Shopify store. */
  const productUrl = (handle) => `https://${CONFIG.storeDomain}/products/${encodeURIComponent(handle)}`;

  /** Shopify CDN image resizing (falls back gracefully for other hosts). */
  function imageUrl(src, width) {
    if (!src) return "";
    if (!/cdn\.shopify\.com|\/cdn\/shop\//.test(src)) return src;
    return src + (src.includes("?") ? "&" : "?") + "width=" + width;
  }

  /* ================================================================
   * 3. Cart state  (localStorage: barksandgoods_cart_v1)
   * ================================================================ */
  const cartListeners = new Set();
  let state = loadState();

  function emptyState() { return { version: 1, items: [], note: "", remote: null, updatedAt: Date.now() }; }

  function loadState() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!raw || raw.version !== 1 || !Array.isArray(raw.items)) return emptyState();
      // Drop anything no longer sold here, and sanitize quantities.
      raw.items = raw.items
        .filter((i) => byVariant.has(String(i.variantId)))
        .map((i) => ({ variantId: String(i.variantId), quantity: clampQty(i.quantity) }));
      raw.note = typeof raw.note === "string" ? raw.note.slice(0, 500) : "";
      return raw;
    } catch (_) {
      return emptyState();
    }
  }

  function saveState() {
    state.updatedAt = Date.now();
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (err) {
      console.warn("[Barks & Goods] Could not save cart (private browsing?)", err);
    }
  }

  function clampQty(q) { return Math.max(1, Math.min(MAX_QTY, Math.floor(Number(q) || 1))); }

  function lineView(item) {
    const hit = byVariant.get(item.variantId);
    if (!hit) return null;
    const { product, variant } = hit;
    return {
      variantId: item.variantId,
      quantity: item.quantity,
      handle: product.handle,
      title: product.title,
      variantTitle: variant.title === "Default Title" ? "" : variant.title,
      category: product.category,
      price: variant.price,
      compareAt: variant.compareAt,
      available: variant.available,
      image: variant.image || product.images[0],
      lineTotal: Math.round(variant.price * item.quantity * 100) / 100
    };
  }

  function getCart() {
    const lines = state.items.map(lineView).filter(Boolean);
    const subtotal = Math.round(lines.reduce((s, l) => s + l.lineTotal, 0) * 100) / 100;
    const count = lines.reduce((s, l) => s + l.quantity, 0);
    const threshold = Number(CONFIG.freeShippingThreshold) || 0;
    return {
      lines, subtotal, count, note: state.note, currency: CONFIG.currency || "USD",
      freeShipping: threshold > 0 ? { threshold, remaining: Math.max(0, threshold - subtotal), progress: Math.min(1, subtotal / threshold) } : null
    };
  }

  function analyticsPayload(lines) {
    const value = Math.round(lines.reduce((s, l) => s + l.price * l.quantity, 0) * 100) / 100;
    return { currency: CONFIG.currency || "USD", value, items: lines };
  }

  function notify() {
    saveState();
    const cart = getCart();
    cartListeners.forEach((fn) => { try { fn(cart); } catch (err) { console.error(err); } });
    emit("cart_updated", cart);
    scheduleRemoteSync();
  }

  function addItem(variantId, quantity = 1) {
    variantId = String(variantId);
    const hit = byVariant.get(variantId);
    if (!hit) throw new Error(`Unknown variant ${variantId}`);
    if (!hit.variant.available) throw new Error("That option is sold out");
    const qty = clampQty(quantity);
    const existing = state.items.find((i) => i.variantId === variantId);
    if (existing) existing.quantity = clampQty(existing.quantity + qty);
    else state.items.push({ variantId, quantity: qty });
    const line = lineView({ variantId, quantity: qty });
    notify();
    emit("add_to_cart", analyticsPayload([line]));
    return line;
  }

  function setQuantity(variantId, quantity) {
    variantId = String(variantId);
    const item = state.items.find((i) => i.variantId === variantId);
    if (!item) return;
    if (Number(quantity) <= 0) return removeItem(variantId);
    const before = item.quantity;
    item.quantity = clampQty(quantity);
    notify();
    if (item.quantity > before) emit("add_to_cart", analyticsPayload([lineView({ variantId, quantity: item.quantity - before })]));
    if (item.quantity < before) emit("remove_from_cart", analyticsPayload([lineView({ variantId, quantity: before - item.quantity })]));
  }

  function removeItem(variantId) {
    variantId = String(variantId);
    const item = state.items.find((i) => i.variantId === variantId);
    if (!item) return;
    const line = lineView(item);
    state.items = state.items.filter((i) => i.variantId !== variantId);
    notify();
    if (line) emit("remove_from_cart", analyticsPayload([line]));
  }

  function setNote(note) {
    state.note = String(note || "").slice(0, 500);
    saveState();
    scheduleRemoteSync();
  }

  function clearCart() { state.items = []; state.note = ""; notify(); }

  function subscribe(fn) { cartListeners.add(fn); return () => cartListeners.delete(fn); }

  // Keep several open tabs in sync.
  window.addEventListener("storage", (e) => {
    if (e.key !== STORAGE_KEY) return;
    state = loadState();
    const cart = getCart();
    cartListeners.forEach((fn) => fn(cart));
  });

  /* ================================================================
   * 4. Zero-config checkout: Shopify cart permalinks
   * ================================================================ */
  function buildPermalink(items, { note } = {}) {
    if (!items.length) throw new Error("Your cart is empty");
    const path = items.map((i) => `${encodeURIComponent(i.variantId)}:${clampQty(i.quantity)}`).join(",");
    const params = new URLSearchParams();
    if (CONFIG.checkoutRef) params.set("ref", CONFIG.checkoutRef);
    params.set("attributes[source]", "barksandgoods-custom-storefront");
    let url = `https://${CONFIG.storeDomain}/cart/${path}?${params.toString()}`;
    if (note) {
      // Keep the whole link within Shopify's URL length limit.
      let trimmed = note;
      while (trimmed && (url + "&note=" + encodeURIComponent(trimmed)).length > URL_BUDGET) trimmed = trimmed.slice(0, -10);
      if (trimmed) url += "&note=" + encodeURIComponent(trimmed);
    }
    return url;
  }

  /* ================================================================
   * 5. Storefront GraphQL API (optional, token-based)
   *    Operations validated against Storefront API 2026-10.
   * ================================================================ */
  const hasToken = () => typeof CONFIG.storefrontAccessToken === "string" && CONFIG.storefrontAccessToken.trim().length > 0;
  const gidVariant = (id) => `gid://shopify/ProductVariant/${id}`;
  const numericId = (gid) => String(gid).split("/").pop().split("?")[0];

  const CART_FIELDS = `fragment CartFields on Cart { id checkoutUrl totalQuantity note cost { subtotalAmount { amount currencyCode } } lines(first: 100) { nodes { id quantity merchandise { ... on ProductVariant { id } } } } }`;
  const GQL = {
    products: `query BngProducts($first: Int!, $after: String) @inContext(country: US) { products(first: $first, after: $after) { pageInfo { hasNextPage endCursor } nodes { handle availableForSale variants(first: 100) { nodes { id availableForSale price { amount currencyCode } compareAtPrice { amount currencyCode } } } } } }`,
    cart: `query BngCart($cartId: ID!) { cart(id: $cartId) { ...CartFields } } ${CART_FIELDS}`,
    cartCreate: `mutation BngCartCreate($input: CartInput!) { cartCreate(input: $input) { cart { ...CartFields } userErrors { field message code } } } ${CART_FIELDS}`,
    cartLinesAdd: `mutation BngCartLinesAdd($cartId: ID!, $lines: [CartLineInput!]!) { cartLinesAdd(cartId: $cartId, lines: $lines) { cart { ...CartFields } userErrors { field message code } } } ${CART_FIELDS}`,
    cartLinesUpdate: `mutation BngCartLinesUpdate($cartId: ID!, $lines: [CartLineUpdateInput!]!) { cartLinesUpdate(cartId: $cartId, lines: $lines) { cart { ...CartFields } userErrors { field message code } } } ${CART_FIELDS}`,
    cartLinesRemove: `mutation BngCartLinesRemove($cartId: ID!, $lineIds: [ID!]!) { cartLinesRemove(cartId: $cartId, lineIds: $lineIds) { cart { ...CartFields } userErrors { field message code } } } ${CART_FIELDS}`,
    cartNoteUpdate: `mutation BngCartNoteUpdate($cartId: ID!, $note: String!) { cartNoteUpdate(cartId: $cartId, note: $note) { cart { ...CartFields } userErrors { field message code } } } ${CART_FIELDS}`
  };

  async function storefront(query, variables = {}) {
    const endpoint = `https://${CONFIG.myshopifyDomain}/api/${CONFIG.storefrontApiVersion}/graphql.json`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "X-Shopify-Storefront-Access-Token": CONFIG.storefrontAccessToken.trim()
        },
        body: JSON.stringify({ query, variables }),
        signal: ctrl.signal
      });
      if (!res.ok) throw new Error(`Storefront API HTTP ${res.status}`);
      const json = await res.json();
      if (json.errors && json.errors.length) throw new Error(json.errors.map((e) => e.message).join("; "));
      return json.data;
    } finally {
      clearTimeout(timer);
    }
  }

  function unwrapCart(payload, op) {
    const result = payload[op];
    if (result.userErrors && result.userErrors.length) {
      throw new Error(result.userErrors.map((e) => e.message).join("; "));
    }
    return result.cart;
  }

  /** Live prices / stock from Shopify. Updates the in-memory catalog. */
  async function refreshLive() {
    if (!hasToken()) return { updated: 0, mode: "snapshot" };
    let after = null, updated = 0;
    do {
      const data = await storefront(GQL.products, { first: 100, after });
      for (const node of data.products.nodes) {
        const product = byHandle.get(node.handle);
        if (!product) continue;
        for (const v of node.variants.nodes) {
          const hit = byVariant.get(numericId(v.id));
          if (!hit || hit.product !== product) continue;
          hit.variant.price = Number(v.price.amount);
          hit.variant.compareAt = v.compareAtPrice ? Number(v.compareAtPrice.amount) : null;
          hit.variant.available = Boolean(v.availableForSale);
          updated++;
        }
      }
      after = data.products.pageInfo.hasNextPage ? data.products.pageInfo.endCursor : null;
    } while (after);
    emit("catalog_updated", { updated, mode: "live" });
    const cart = getCart();
    cartListeners.forEach((fn) => fn(cart));
    return { updated, mode: "live" };
  }

  // Mirror the local cart into a Shopify cart, one sync at a time.
  let syncChain = Promise.resolve();
  let syncTimer = null;

  function scheduleRemoteSync() {
    if (!hasToken()) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { syncRemote().catch(() => { /* reported via error hook */ }); }, 450);
  }

  function syncRemote() {
    syncChain = syncChain.then(doSync, doSync);
    return syncChain;
  }

  async function doSync() {
    if (!hasToken()) return null;
    try {
      let cart = null;
      const remoteId = state.remote && state.remote.cartId;
      if (remoteId) cart = (await storefront(GQL.cart, { cartId: remoteId })).cart; // null if expired / checked out
      if (!cart) {
        if (!state.items.length) { state.remote = null; saveState(); return null; }
        cart = unwrapCart(await storefront(GQL.cartCreate, { input: {
          lines: state.items.map((i) => ({ merchandiseId: gidVariant(i.variantId), quantity: i.quantity })),
          note: state.note || null,
          attributes: [{ key: "source", value: "barksandgoods-custom-storefront" }]
        } }), "cartCreate");
      } else {
        const remoteLines = new Map(cart.lines.nodes.map((l) => [numericId(l.merchandise.id), l]));
        const localIds = new Set(state.items.map((i) => i.variantId));
        const toAdd = state.items.filter((i) => !remoteLines.has(i.variantId));
        const toUpdate = state.items.filter((i) => remoteLines.has(i.variantId) && remoteLines.get(i.variantId).quantity !== i.quantity);
        const toRemove = [...remoteLines.entries()].filter(([vid]) => !localIds.has(vid)).map(([, l]) => l.id);
        if (toRemove.length) cart = unwrapCart(await storefront(GQL.cartLinesRemove, { cartId: cart.id, lineIds: toRemove }), "cartLinesRemove");
        if (toUpdate.length) cart = unwrapCart(await storefront(GQL.cartLinesUpdate, { cartId: cart.id, lines: toUpdate.map((i) => ({ id: remoteLines.get(i.variantId).id, quantity: i.quantity })) }), "cartLinesUpdate");
        if (toAdd.length) cart = unwrapCart(await storefront(GQL.cartLinesAdd, { cartId: cart.id, lines: toAdd.map((i) => ({ merchandiseId: gidVariant(i.variantId), quantity: i.quantity })) }), "cartLinesAdd");
        if ((cart.note || "") !== (state.note || "")) cart = unwrapCart(await storefront(GQL.cartNoteUpdate, { cartId: cart.id, note: state.note || "" }), "cartNoteUpdate");
      }
      state.remote = { cartId: cart.id, checkoutUrl: cart.checkoutUrl };
      saveState();
      return cart;
    } catch (err) {
      emit("error", { where: "storefront-cart-sync", message: err.message });
      throw err;
    }
  }

  /* ================================================================
   * 6. Checkout + Buy Now
   * ================================================================ */
  function go(url) { window.location.assign(url); }
  const customCheckout = () => CONFIG.checkoutMode === "custom";

  async function checkout() {
    const cart = getCart();
    if (!cart.lines.length) throw new Error("Your cart is empty");
    if (customCheckout()) {
      emit("checkout_start", { ...analyticsPayload(cart.lines), mode: "custom" });
      return go("checkout.html");
    }
    emit("checkout_start", { ...analyticsPayload(cart.lines), mode: hasToken() ? "storefront-api" : "permalink" });
    if (hasToken()) {
      try {
        clearTimeout(syncTimer);
        const remote = await syncRemote();
        if (remote && remote.checkoutUrl) return go(remote.checkoutUrl);
      } catch (err) {
        console.warn("[Barks & Goods] Storefront API checkout failed, using cart permalink instead:", err);
      }
    }
    go(buildPermalink(state.items, { note: state.note }));
  }

  async function buyNow(variantId, quantity = 1) {
    variantId = String(variantId);
    const line = lineView({ variantId, quantity: clampQty(quantity) });
    if (!line) throw new Error("That product is no longer available");
    if (!line.available) throw new Error("That option is sold out");
    if (customCheckout()) {
      emit("checkout_start", { ...analyticsPayload([line]), mode: "custom", buyNow: true });
      return go("checkout.html?buy=" + encodeURIComponent(variantId) + ":" + line.quantity);
    }
    emit("checkout_start", { ...analyticsPayload([line]), mode: hasToken() ? "storefront-api" : "permalink", buyNow: true });
    if (hasToken()) {
      try {
        const cart = unwrapCart(await storefront(GQL.cartCreate, { input: {
          lines: [{ merchandiseId: gidVariant(variantId), quantity: line.quantity }],
          attributes: [{ key: "source", value: "barksandgoods-custom-storefront" }]
        } }), "cartCreate");
        return go(cart.checkoutUrl);
      } catch (err) {
        console.warn("[Barks & Goods] Buy Now via Storefront API failed, using cart permalink:", err);
      }
    }
    go(buildPermalink([{ variantId, quantity: line.quantity }]));
  }

  /* ================================================================
   * Public API
   * ================================================================ */
  window.BarksAndGoodsHooks = Hooks;
  window.BarksAndGoodsShop = Object.freeze({
    config: CONFIG,
    mode: () => (customCheckout() ? "custom" : hasToken() ? "storefront-api" : "permalink"),
    // catalog
    products, categories: CATALOG.categories || [], catalogGeneratedAt: CATALOG.generatedAt,
    getProduct: (handle) => byHandle.get(handle) || null,
    getVariant: (id) => byVariant.get(String(id)) || null,
    productPriceRange, productUrl, imageUrl, formatMoney,
    refreshLive,
    // cart
    getCart, addItem, setQuantity, removeItem, setNote, clearCart, subscribe,
    // checkout
    checkout, buyNow, buildPermalink,
    // analytics helpers the UI uses
    trackProductView(product, variant) {
      const v = variant || product.variants[0];
      emit("product_view", analyticsPayload([{ variantId: String(v.id), quantity: 1, title: product.title,
        variantTitle: v.title, category: product.category, price: v.price, handle: product.handle }]));
    },
    trackSearch(query, resultCount) { emit("search", { query, resultCount }); },
    trackNewsletter(email) { emit("newsletter_signup", { email, currency: CONFIG.currency, value: 0, items: [] }); }
  });

  // Kick off a live refresh as soon as a token is configured.
  if (hasToken()) {
    refreshLive().catch((err) => {
      console.warn("[Barks & Goods] Live refresh failed — showing the bundled catalog snapshot.", err);
      emit("error", { where: "live-refresh", message: err.message });
    });
  }
})();
