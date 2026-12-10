/**
 * Barks & Goods - custom checkout page (checkout.html).
 * Shows the cart, the address form, shipping speed and the payment choices
 * (Card / Venmo / Cash App / PayPal / Bank transfer, whatever /api/checkout-config says is on),
 * then posts to /api/orders. The server recalculates every price; the prices here are for display.
 */
(function () {
  "use strict";
  const Shop = window.BarksAndGoodsShop;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = (n) => Shop.formatMoney(n);
  const STATES = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR VI GU".split(" ");
  const ICONS = {}; // e.g. { stripe: "&#128179;" } to show a small icon before a label

  const params = new URLSearchParams(location.search);
  const buy = params.get("buy"); // "variantId:qty" from a Buy Now button
  let items;
  if (buy && /^\d+:\d+$/.test(buy)) {
    const [variantId, q] = buy.split(":");
    items = [{ variantId, quantity: Math.max(1, Math.min(99, Number(q))) }];
  } else {
    items = Shop.getCart().lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity }));
  }
  const lines = items.map((i) => {
    const hit = Shop.getVariant(i.variantId);
    if (!hit) return null;
    const v = hit.variant, p = hit.product;
    return { variantId: String(v.id), quantity: i.quantity, title: p.title, variantTitle: v.title === "Default Title" ? "" : v.title,
      price: v.price, available: v.available, image: v.image || (p.images && p.images[0]) };
  }).filter(Boolean);

  let config = { methods: [], shipping: { freeThreshold: 70, standard: 8, express: 15 } };
  const subtotal = () => Math.round(lines.reduce((s, l) => s + l.price * l.quantity, 0) * 100) / 100;
  const shipMethod = () => (document.querySelector("input[name=shippingMethod]:checked") || {}).value || "standard";
  const shipCost = (m) => m === "express" ? config.shipping.express : (subtotal() >= config.shipping.freeThreshold ? 0 : config.shipping.standard);

  function notice(html, kind) { $("#coNotice").innerHTML = html ? '<div class="co-msg co-msg--' + kind + '">' + html + "</div>" : ""; }
  function error(html) { $("#coError").innerHTML = html ? '<div class="co-msg co-msg--err">' + html + "</div>" : ""; }

  function renderSummary() {
    $("#coLines").innerHTML = lines.map((l) => '<li class="co-line"><img src="' + esc(Shop.imageUrl(l.image, 120)) + '" alt="" loading="lazy">' +
      '<div><div class="co-line__t">' + esc(l.title) + "</div>" + (l.variantTitle ? '<div class="co-line__v">' + esc(l.variantTitle) + "</div>" : "") +
      '<div class="co-line__v">Qty ' + l.quantity + (l.available ? "" : ' &middot; <strong style="color:#b00020">Sold out</strong>') + "</div></div>" +
      "<div>" + money(l.price * l.quantity) + "</div></li>").join("");
    const s = subtotal(), sh = shipCost(shipMethod());
    $("#coTotals").innerHTML = "<div><span>Subtotal</span><span>" + money(s) + "</span></div>" +
      "<div><span>Shipping</span><span>" + (sh === 0 ? "Free" : money(sh)) + "</span></div>" +
      '<div class="co-grand"><span>Total</span><span>' + money(s + sh) + "</span></div>" +
      '<p class="co-taxnote"><span class="co-taxnote__i" aria-hidden="true">i</span><span>Sales tax isn&rsquo;t charged at checkout. Any applicable taxes are paid when you receive your order.</span></p>' +
      '<p class="co-small">Prices are confirmed by our server when you place the order.</p>';
  }

  function renderShipping() {
    const free = subtotal() >= config.shipping.freeThreshold;
    $("#coShip").innerHTML =
      '<label class="co-opt"><input type="radio" name="shippingMethod" value="standard" checked><span><span class="co-opt__label">Standard ' + (free ? "&middot; Free" : "&middot; " + money(config.shipping.standard)) + '</span><span class="co-opt__blurb">' + (free ? "Free on orders of " + money(config.shipping.freeThreshold) + " or more." : "Free on orders of " + money(config.shipping.freeThreshold) + " or more.") + "</span></span></label>" +
      '<label class="co-opt"><input type="radio" name="shippingMethod" value="express"><span><span class="co-opt__label">Express &middot; ' + money(config.shipping.express) + '</span><span class="co-opt__blurb">Faster delivery.</span></span></label>';
    document.querySelectorAll("input[name=shippingMethod]").forEach((r) => r.addEventListener("change", renderSummary));
  }

  function renderMethods() {
    if (!config.methods.length) { $("#coPay").innerHTML = '<p class="co-msg co-msg--err">No payment methods are switched on yet.</p>'; return; }
    $("#coPay").innerHTML = config.methods.map((m, i) =>
      '<label class="co-opt"><input type="radio" name="paymentMethod" value="' + esc(m.id) + '"' + (i === 0 ? " checked" : "") + ">" +
      '<span><span class="co-opt__label">' + (ICONS[m.id] ? '<span aria-hidden="true">' + ICONS[m.id] + "</span> " : "") + esc(m.label) + "</span>" +
      '<span class="co-opt__blurb">' + esc(m.blurb) + "</span></span></label>").join("");
  }

  function shopifyFallback() {
    if (!lines.length || !Shop.buildPermalink) return "";
    return ' <a href="' + esc(Shop.buildPermalink(lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })))) + '">Use the Shopify checkout instead</a>.';
  }

  async function init() {
    const st = $("#coState");
    STATES.forEach((s) => { const o = document.createElement("option"); o.value = s; o.textContent = s; st.appendChild(o); });
    if (params.get("cancelled")) notice("Card payment was cancelled, so nothing was charged. Your cart is still here. You can try again or pick another payment method.", "warn");
    if (!lines.length) {
      $("#coForm").hidden = true;
      notice('Your cart is empty. <a href="index.html">Go back to the shop</a>.', "warn");
      renderSummary();
      return;
    }
    try {
      const res = await fetch("/api/checkout-config", { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error("HTTP " + res.status);
      config = await res.json();
    } catch (e) {
      notice("The checkout server isn't reachable right now." + shopifyFallback(), "err");
    }
    renderShipping(); renderMethods(); renderSummary();
  }

  $("#coForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    error("");
    const f = e.currentTarget;
    f.querySelectorAll(".co-invalid").forEach((x) => x.classList.remove("co-invalid"));
    const bad = [...f.querySelectorAll("input[required], select[required]")].filter((x) => !x.checkValidity());
    if (bad.length) { bad.forEach((x) => x.classList.add("co-invalid")); bad[0].focus(); error("Please fill in the highlighted fields."); return; }
    if (lines.some((l) => !l.available)) { error('An item is sold out. <a href="index.html">Edit your cart</a>.'); return; }
    const method = (f.querySelector("input[name=paymentMethod]:checked") || {}).value;
    if (!method) { error("Pick a payment method."); return; }
    const fd = new FormData(f);
    const body = {
      items: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity, price: l.price })),
      customer: { email: fd.get("email"), phone: fd.get("phone"), name: fd.get("name"), address1: fd.get("address1"), address2: fd.get("address2"),
        city: fd.get("city"), state: fd.get("state"), zip: fd.get("zip"), country: "US" },
      shippingMethod: shipMethod(), paymentMethod: method, note: fd.get("note"), website: fd.get("website"),
    };
    const btn = $("#coPlace"); const label = btn.textContent;
    btn.disabled = true; btn.textContent = method === "stripe" ? "Opening secure card payment…" : "Placing your order…";
    try {
      const res = await fetch("/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      let data = {};
      try { data = await res.json(); } catch (_) { /* not JSON */ }
      if (!res.ok) {
        if (data.field) { const el = f.querySelector('[name="' + data.field + '"]'); if (el) { el.classList.add("co-invalid"); el.focus(); } }
        throw new Error(data.message || "Something went wrong (HTTP " + res.status + "). Please try again.");
      }
      // Card: keep the cart until Stripe sends them back to the thank-you page (it clears it there).
      if (data.redirectUrl) { location.assign(data.redirectUrl); return; }
      try { if (!buy) Shop.clearCart(); } catch (_) { /* */ }
      try { sessionStorage.setItem("bg_last_order", JSON.stringify(data)); } catch (_) { /* */ }
      location.assign(data.thankYouUrl);
    } catch (err) {
      error(esc(err.message));
      btn.disabled = false; btn.textContent = label;
    }
  });
  window.addEventListener("pageshow", () => { const b = $("#coPlace"); if (b) { b.disabled = false; b.textContent = "Place order"; } });

  init();
})();
