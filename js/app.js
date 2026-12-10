/**
 * Barks & Goods — storefront UI
 * Renders the page from the real catalog (js/products-data.js) and wires
 * every button to the Shopify selling hooks (js/shopify-hooks.js).
 */
(function () {
  "use strict";

  const Shop = window.BarksAndGoodsShop;
  const Hooks = window.BarksAndGoodsHooks;
  if (!Shop || !Hooks) {
    document.body.insertAdjacentHTML("afterbegin", '<p style="padding:16px;background:#C85A32;color:#fff">Store scripts failed to load. Make sure the js/ folder sits next to index.html.</p>');
    return;
  }
  const CONFIG = Shop.config;

  /* ---------------------------------------------------------- helpers */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ESC[c]);
  const money = Shop.formatMoney;
  const img = Shop.imageUrl;
  const icon = (name) => `<svg aria-hidden="true"><use href="#icon-${name}"/></svg>`;
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const catName = (id) => (Shop.categories.find((c) => c.id === id) || {}).name || "Goods";
  const pctOff = (price, was) => (was && was > price ? Math.round((1 - price / was) * 100) : 0);
  const products = Shop.products;

  /* ---------------------------------------------------------- state */
  const ui = { category: "all", query: "", sort: "featured", visible: Number(CONFIG.pageSize) || 12 };

  /* ---------------------------------------------------------- featured order */
  const featuredRank = (() => {
    const pinned = (CONFIG.featuredHandles || []).filter((h) => Shop.getProduct(h));
    const rest = products.filter((p) => !pinned.includes(p.handle));
    // Round-robin through categories so the first screen shows variety.
    const buckets = Shop.categories.map((c) => rest.filter((p) => p.category === c.id));
    const leftovers = rest.filter((p) => !Shop.categories.some((c) => c.id === p.category));
    const order = [...pinned];
    for (let i = 0; buckets.some((b) => b[i]); i++) buckets.forEach((b) => b[i] && order.push(b[i].handle));
    leftovers.forEach((p) => order.push(p.handle));
    return new Map(order.map((h, i) => [h, i]));
  })();

  /* ---------------------------------------------------------- nav */
  function renderNav() {
    const top = [...Shop.categories].sort((a, b) => b.count - a.count).slice(0, 5);
    $("#navLinks").innerHTML = top.map((c) => `<a href="#shop" data-cat="${esc(c.id)}">${esc(c.name.split(/,| &/)[0])}</a>`).join("") + `<a href="#faq">FAQ</a>`;
    $("#mobileMenu").innerHTML =
      `<label class="search" for="mobileSearch">${icon("search")}<span class="sr-only">Search products</span><input id="mobileSearch" type="search" placeholder="Search the collection" autocomplete="off"></label>` +
      `<a href="#shop" data-cat="all">Shop all</a>` +
      Shop.categories.map((c) => `<a href="#shop" data-cat="${esc(c.id)}">${esc(c.name)}</a>`).join("") +
      `<a href="#faq">FAQ</a>`;
    $("#footerCats").innerHTML = Shop.categories.map((c) => `<li><a href="#shop" data-cat="${esc(c.id)}">${esc(c.name)}</a></li>`).join("");
    $("#marquee").innerHTML = [...Shop.categories, ...Shop.categories].map((c) => `<span>${esc(c.name)}</span>`).join("");

    const toggle = $("#menuToggle");
    toggle.addEventListener("click", () => {
      const open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(open));
      $("#mobileMenu").hidden = !open;
    });
    window.addEventListener("scroll", () => $(".nav").classList.toggle("is-scrolled", window.scrollY > 10), { passive: true });
  }

  // Any element with data-cat filters the catalog.
  document.addEventListener("click", (e) => {
    const a = e.target.closest("[data-cat]");
    if (!a) return;
    setCategory(a.dataset.cat);
    $("#mobileMenu").hidden = true;
    $("#menuToggle").setAttribute("aria-expanded", "false");
  });

  /* ---------------------------------------------------------- hero */
  function renderHero() {
    const picks = (CONFIG.heroHandles || []).map(Shop.getProduct).filter(Boolean);
    const list = picks.length ? picks : products.slice(0, 4);
    $("#heroArt").innerHTML =
      `<div class="hero__badge" aria-hidden="true"><span>Free shipping<strong>$70+</strong></span></div>` +
      list.slice(0, 3).map((p, i) => {
        const r = Shop.productPriceRange(p);
        return `<button class="hero-tile" type="button" data-qv="${esc(p.handle)}" aria-label="Quick view: ${esc(p.title)}">
          <img src="${esc(img(p.images[0], i === 0 ? 1100 : 600))}" alt="${esc(p.title)}" ${i === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">
          <span class="hero-tile__tag"><span>${esc(p.title)}</span><span>${r.min !== r.max ? "From " : ""}${money(r.min)}</span></span>
        </button>`;
      }).join("");
    $("#heroStat").innerHTML = `<strong>${products.length}</strong> goods across <strong>${Shop.categories.length}</strong> categories, synced from barksandgoods.com.`;
    const us = products.filter((p) => p.usWarehouse).length;
    if (us) $("#usCount").textContent = `${us} of our products are stocked in U.S. warehouses. Orders are processed in 2–3 business days.`;
  }

  /* ---------------------------------------------------------- categories */
  function renderCategories() {
    const cats = [...Shop.categories].sort((a, b) => b.count - a.count);
    $("#catGrid").innerHTML = cats.map((c, i) => {
      const inCat = products.filter((p) => p.category === c.id).sort((a, b) => featuredRank.get(a.handle) - featuredRank.get(b.handle));
      const cover = inCat[0];
      const wide = i < (4 - (cats.length % 4)) % 4; // widen the first few cards so rows come out even
      return `<button type="button" class="cat-card${wide ? " cat-card--wide" : ""}" data-cat="${esc(c.id)}">
        ${cover ? `<img src="${esc(img(cover.images[0], wide ? 900 : 600))}" alt="" loading="lazy" decoding="async">` : ""}
        <span class="cat-card__count">${c.count} ${c.count === 1 ? "item" : "items"}</span>
        <span class="cat-card__body"><h3>${esc(c.name)}</h3><p>${esc(c.blurb)}</p></span>
      </button>`;
    }).join("");
  }

  /* ---------------------------------------------------------- catalog */
  function renderPills() {
    const all = [{ id: "all", name: "All", count: products.length }, ...Shop.categories];
    $("#filterPills").innerHTML = all.map((c) =>
      `<button class="pill" type="button" role="tab" aria-selected="${ui.category === c.id}" data-filter="${esc(c.id)}">${esc(c.name)}<small>${c.count}</small></button>`).join("");
  }

  function searchHaystack(p) {
    if (!p._hay) {
      p._hay = [p.title, p.type, catName(p.category), p.excerpt, ...p.variants.map((v) => v.title)].join(" ").toLowerCase();
    }
    return p._hay;
  }

  function filtered() {
    const words = ui.query.toLowerCase().split(/\s+/).filter(Boolean);
    let list = products.filter((p) =>
      (ui.category === "all" || p.category === ui.category) &&
      words.every((w) => searchHaystack(p).includes(w)));
    const price = (p) => Shop.productPriceRange(p).min;
    const save = (p) => { const r = Shop.productPriceRange(p); return pctOff(r.min, r.compareAt); };
    const sorters = {
      featured: (a, b) => featuredRank.get(a.handle) - featuredRank.get(b.handle),
      "price-asc": (a, b) => price(a) - price(b),
      "price-desc": (a, b) => price(b) - price(a),
      newest: (a, b) => String(b.createdAt).localeCompare(String(a.createdAt)),
      savings: (a, b) => save(b) - save(a)
    };
    return list.sort(sorters[ui.sort] || sorters.featured);
  }

  function cardHtml(p, i) {
    const r = Shop.productPriceRange(p);
    const off = pctOff(r.min, r.compareAt);
    const multi = p.variants.length > 1;
    const firstOpt = p.options.length ? [...new Set(p.variants.map((v) => v.options[0]))] : [];
    const sw = firstOpt.slice(0, 3).map((o) => `<span class="swatch">${esc(o)}</span>`).join("") +
      (firstOpt.length > 3 ? `<span class="swatch">+${firstOpt.length - 3}</span>` : "");
    const alt = p.images[1];
    return `<article class="card" style="animation-delay:${Math.min(i % 12, 8) * 40}ms">
      <div class="card__frame">
        <button class="card__media" type="button" data-qv="${esc(p.handle)}" aria-label="Quick view: ${esc(p.title)}">
          <img src="${esc(img(p.images[0], 600))}" srcset="${esc(img(p.images[0], 400))} 400w, ${esc(img(p.images[0], 700))} 700w" sizes="(max-width:760px) 50vw, 25vw" alt="${esc(p.title)}" loading="lazy" decoding="async">
          ${alt ? `<img class="alt" src="${esc(img(alt, 600))}" alt="" loading="lazy" decoding="async">` : ""}
        </button>
        <div class="card__badges">
          ${!r.available ? '<span class="badge badge--out">Sold out</span>' : off >= 5 ? `<span class="badge badge--sale">Save ${off}%</span>` : ""}
          ${p.usWarehouse ? '<span class="badge badge--us">U.S. Warehouse</span>' : ""}
        </div>
        <button class="card__quick" type="button" data-qv="${esc(p.handle)}">${icon("eye")} Quick View</button>
      </div>
      <div class="card__body">
        <span class="card__cat">${esc(catName(p.category))}</span>
        <button class="card__title" type="button" data-qv="${esc(p.handle)}">${esc(p.title)}</button>
        <span class="card__stars" data-stars-for="${esc(p.handle)}" hidden></span>
        <div class="price">
          ${r.min !== r.max ? '<span class="price__from">From</span>' : ""}
          <span class="price__now">${money(r.min)}</span>
          ${r.compareAt ? `<span class="price__was">${money(r.compareAt)}</span>` : ""}
        </div>
        <div class="swatches">${sw}</div>
        <div class="card__actions">
          ${!r.available
            ? '<button class="btn btn--ghost" type="button" disabled>Sold out</button>'
            : multi
              ? `<button class="btn btn--dark" type="button" data-qv="${esc(p.handle)}">Choose options</button>`
              : `<button class="btn btn--dark" type="button" data-add="${esc(p.variants[0].id)}">${icon("bag")} Add to Cart</button>`}
        </div>
      </div>
    </article>`;
  }

  function renderGrid() {
    const list = filtered();
    const shown = list.slice(0, ui.visible);
    $("#productGrid").innerHTML = shown.map(cardHtml).join("");
    $("#emptyState").hidden = list.length > 0;
    const label = ui.category === "all" ? "products" : catName(ui.category);
    $("#resultCount").textContent = `${list.length} ${list.length === 1 ? "product" : label === "products" ? "products" : "products in " + label}${ui.query ? ` matching “${ui.query}”` : ""}`;
    $("#loadMeta").textContent = list.length ? `Showing ${shown.length} of ${list.length}` : "";
    $("#loadBar").style.width = list.length ? `${(shown.length / list.length) * 100}%` : "0";
    $("#loadMore").hidden = shown.length >= list.length;
    $(".load-more").hidden = !list.length;
    $$("#filterPills .pill").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.filter === ui.category)));
  }

  function setCategory(id) {
    ui.category = Shop.categories.some((c) => c.id === id) ? id : "all";
    ui.visible = Number(CONFIG.pageSize) || 12;
    renderGrid();
  }

  const reportSearch = debounce((q, n) => { if (q.length >= 2) Shop.trackSearch(q, n); }, 800);
  function setQuery(q, source) {
    ui.query = q.trim();
    if (source && source.id !== "shopSearch" && ui.query) ui.category = "all"; // header search covers everything
    ui.visible = Number(CONFIG.pageSize) || 12;
    ["#navSearch", "#shopSearch", "#mobileSearch"].forEach((s) => { const el = $(s); if (el && el !== source) el.value = q; });
    renderGrid();
    reportSearch(ui.query, filtered().length);
  }

  function wireCatalog() {
    // Offer a "Biggest Savings" sort only when some products actually have a compare-at price.
    if (products.some((p) => Shop.productPriceRange(p).compareAt)) {
      $("#sortSelect").insertAdjacentHTML("beforeend", '<option value="savings">Biggest Savings</option>');
    }
    $("#filterPills").addEventListener("click", (e) => { const b = e.target.closest("[data-filter]"); if (b) setCategory(b.dataset.filter); });
    $("#sortSelect").addEventListener("change", (e) => { ui.sort = e.target.value; renderGrid(); });
    $("#loadMore").addEventListener("click", () => { ui.visible += Number(CONFIG.pageSize) || 12; renderGrid(); });
    $("#clearFilters").addEventListener("click", () => { ui.category = "all"; setQuery("", null); });
    const onSearch = debounce((e) => setQuery(e.target.value, e.target), 180);
    document.addEventListener("input", (e) => { if (["navSearch", "shopSearch", "mobileSearch"].includes(e.target.id)) onSearch(e); });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && ["navSearch", "mobileSearch"].includes(e.target.id)) {
        e.preventDefault(); setQuery(e.target.value, e.target); $("#shop").scrollIntoView({ behavior: "smooth" });
      }
    });
    $("#navSearch").addEventListener("focus", () => {
      if (window.scrollY < $("#shop").offsetTop - 400) $("#shop").scrollIntoView({ behavior: "smooth" });
    });
    document.querySelectorAll('[data-sort="featured"]').forEach((a) => a.addEventListener("click", () => {
      ui.sort = "featured"; $("#sortSelect").value = "featured"; setCategory("all");
    }));
  }

  /* ---------------------------------------------------------- add / buy */
  document.addEventListener("click", (e) => {
    const add = e.target.closest("[data-add]");
    if (add) { addToCart(add.dataset.add, 1, add); return; }
    const qv = e.target.closest("[data-qv]");
    if (qv) openQuickView(qv.dataset.qv);
  });

  function addToCart(variantId, qty, btn) {
    try {
      const line = Shop.addItem(variantId, qty);
      if (btn) { const html = btn.innerHTML; btn.innerHTML = "Added ✓"; btn.disabled = true; setTimeout(() => { btn.innerHTML = html; btn.disabled = false; }, 1200); }
      toast(`<img src="${esc(img(line.image, 120))}" alt=""><span>Added to cart</span><button type="button" data-open-cart>View cart</button>`);
      const cb = $("#cartOpen"); cb.classList.remove("is-bump"); void cb.offsetWidth; cb.classList.add("is-bump");
    } catch (err) {
      toast(esc(err.message));
    }
  }

  /* ---------------------------------------------------------- quick view */
  const dlg = $("#quickView");
  let qv = null; // { product, selected: [], qty, image }

  function openQuickView(handle) {
    const product = Shop.getProduct(handle);
    if (!product) return;
    const first = product.variants.find((v) => v.available) || product.variants[0];
    qv = { product, selected: product.options.length ? [...first.options] : [], qty: 1, image: first.image || product.images[0] };
    renderQuickView(true);
    if (!dlg.open) { if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", ""); }
    document.body.classList.add("is-locked");
    if (location.hash !== `#product/${handle}`) history.replaceState(null, "", `#product/${handle}`);
    Shop.trackProductView(product, first);
  }

  function closeQuickView() {
    if (dlg.open) { if (typeof dlg.close === "function") dlg.close(); else dlg.removeAttribute("open"); }
  }
  dlg.addEventListener("close", () => {
    document.body.classList.remove("is-locked");
    qv = null;
    if (location.hash.startsWith("#product/")) history.replaceState(null, "", location.pathname + location.search);
  });
  dlg.addEventListener("click", (e) => { if (e.target === dlg) closeQuickView(); });

  function currentVariant() {
    const p = qv.product;
    if (!p.options.length) return p.variants[0];
    return p.variants.find((v) => v.options.every((o, i) => o === qv.selected[i])) || null;
  }

  function optionAvailable(optIndex, value) {
    return qv.product.variants.some((v) => v.available && v.options[optIndex] === value &&
      v.options.every((o, i) => i === optIndex || i > optIndex || o === qv.selected[i]));
  }

  function renderQuickView(resetGallery) {
    const p = qv.product;
    const v = currentVariant();
    const gallery = [...new Set([...(v && v.image ? [v.image] : []), ...p.images])];
    if (resetGallery || (v && v.image)) qv.image = (v && v.image) || qv.image || p.images[0];
    const off = v ? pctOff(v.price, v.compareAt) : 0;
    const canBuy = v && v.available;

    const optionsHtml = p.options.map((name, oi) => {
      const values = [...new Set(p.variants.map((x) => x.options[oi]))];
      return `<fieldset class="opt-group"><legend>${esc(name)}: <span>${esc(qv.selected[oi] || "")}</span></legend>
        <div class="opt-list">${values.map((val) => `<button type="button" class="opt${optionAvailable(oi, val) ? "" : " is-unavailable"}" data-opt="${oi}" data-val="${esc(val)}" aria-pressed="${qv.selected[oi] === val}">${esc(val)}</button>`).join("")}</div>
      </fieldset>`;
    }).join("");

    $("#qvInner").innerHTML = `
      <button class="icon-btn qv-close" type="button" data-close-qv aria-label="Close">${icon("close")}</button>
      <div class="qv-gallery">
        <div class="qv-main"><img id="qvMainImg" src="${esc(img(qv.image, 1000))}" alt="${esc(p.title)}"></div>
        ${gallery.length > 1 ? `<div class="qv-thumbs">${gallery.map((g, i) => `<button type="button" data-thumb="${esc(g)}" aria-label="Image ${i + 1}" aria-current="${g === qv.image}"><img src="${esc(img(g, 160))}" alt="" loading="lazy"></button>`).join("")}</div>` : ""}
      </div>
      <div class="qv-info">
        <span class="card__cat">${esc(catName(p.category))}${p.usWarehouse ? " · U.S. Warehouse" : ""}</span>
        <h2 id="qvTitle">${esc(p.title)}</h2>
        <div class="price">
          <span class="price__now">${v ? money(v.price) : "—"}</span>
          ${v && v.compareAt > v.price ? `<span class="price__was">${money(v.compareAt)}</span><span class="badge badge--sale">Save ${off}%</span>` : ""}
        </div>
        ${optionsHtml}
        <div class="qv-buy">
          <div class="qty" aria-label="Quantity">
            <button type="button" data-qvqty="-1" aria-label="Decrease quantity">${icon("minus")}</button>
            <input id="qvQty" type="number" min="1" max="99" value="${qv.qty}" aria-label="Quantity" inputmode="numeric">
            <button type="button" data-qvqty="1" aria-label="Increase quantity">${icon("plus")}</button>
          </div>
          <button class="btn btn--primary" type="button" data-qv-add ${canBuy ? "" : "disabled"}>${canBuy ? `${icon("bag")} Add to Cart` : v ? "Sold out" : "Unavailable"}</button>
          <button class="btn btn--sage" type="button" data-qv-buy ${canBuy ? "" : "disabled"}>${icon("lock")} ${CONFIG.checkoutMode === "custom" ? "Buy Now" : "Buy Now with Shopify"}</button>
        </div>
        <div class="qv-perks">
          <span>${icon("truck")} Free U.S. standard shipping on orders $70+</span>
          <span>${icon("return")} 30-day returns with a free return label</span>
        </div>
        <a class="qv-link" href="${esc(Shop.productUrl(p.handle))}" target="_blank" rel="noopener">View on our Shopify store ${icon("external")}</a>
        ${p.descriptionHtml ? `<div class="qv-desc">${p.descriptionHtml}</div>` : ""}
        <section class="reviews" data-reviews-for="${esc(p.handle)}" aria-label="Customer reviews" hidden></section>
      </div>`;
  }

  dlg.addEventListener("click", (e) => {
    if (!qv) return;
    const t = e.target;
    if (t.closest("[data-close-qv]")) return closeQuickView();
    const opt = t.closest("[data-opt]");
    if (opt) {
      const oi = Number(opt.dataset.opt);
      qv.selected[oi] = opt.dataset.val;
      // If the combo doesn't exist, snap later options to the first valid one.
      if (!currentVariant()) {
        const match = qv.product.variants.find((v) => v.options.slice(0, oi + 1).every((o, i) => o === qv.selected[i]) && v.available) ||
          qv.product.variants.find((v) => v.options.slice(0, oi + 1).every((o, i) => o === qv.selected[i]));
        if (match) qv.selected = [...match.options];
      }
      const scroll = $(".qv-info", dlg).scrollTop;
      renderQuickView(false);
      $(".qv-info", dlg).scrollTop = scroll;
      return;
    }
    const thumb = t.closest("[data-thumb]");
    if (thumb) {
      qv.image = thumb.dataset.thumb;
      $("#qvMainImg").src = img(qv.image, 1000);
      $$("[data-thumb]", dlg).forEach((b) => b.setAttribute("aria-current", String(b === thumb)));
      return;
    }
    const step = t.closest("[data-qvqty]");
    if (step) {
      qv.qty = Math.max(1, Math.min(99, qv.qty + Number(step.dataset.qvqty)));
      $("#qvQty").value = qv.qty;
      return;
    }
    const v = currentVariant();
    if (t.closest("[data-qv-add]") && v) { addToCart(v.id, qv.qty, null); closeQuickView(); return; }
    if (t.closest("[data-qv-buy]") && v) {
      const b = t.closest("[data-qv-buy]"); b.disabled = true; b.textContent = "Opening secure checkout…";
      Shop.buyNow(v.id, qv.qty).catch((err) => { b.disabled = false; toast(esc(err.message)); });
    }
  });
  dlg.addEventListener("change", (e) => {
    if (e.target.id === "qvQty" && qv) { qv.qty = Math.max(1, Math.min(99, Math.floor(Number(e.target.value) || 1))); e.target.value = qv.qty; }
  });

  function openFromHash() {
    const m = location.hash.match(/^#product\/(.+)$/);
    if (m) openQuickView(decodeURIComponent(m[1]));
  }
  window.addEventListener("hashchange", openFromHash);

  /* ---------------------------------------------------------- cart drawer */
  const drawer = $("#cartDrawer");
  const scrim = $("#scrim");
  let lastFocus = null;

  function openCart() {
    lastFocus = document.activeElement;
    scrim.hidden = false;
    requestAnimationFrame(() => { scrim.classList.add("is-open"); drawer.classList.add("is-open"); });
    drawer.setAttribute("aria-hidden", "false");
    $("#cartOpen").setAttribute("aria-expanded", "true");
    document.body.classList.add("is-locked");
    setTimeout(() => $("#cartClose").focus(), 50);
  }
  function closeCart() {
    scrim.classList.remove("is-open"); drawer.classList.remove("is-open");
    drawer.setAttribute("aria-hidden", "true");
    $("#cartOpen").setAttribute("aria-expanded", "false");
    document.body.classList.remove("is-locked");
    setTimeout(() => { scrim.hidden = true; }, 350);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  $("#cartOpen").addEventListener("click", openCart);
  $("#cartClose").addEventListener("click", closeCart);
  scrim.addEventListener("click", closeCart);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && drawer.classList.contains("is-open")) closeCart(); });
  document.addEventListener("click", (e) => { if (e.target.closest("[data-open-cart]")) { hideToast(); openCart(); } });

  function renderCart(cart) {
    $("#cartBadge").textContent = cart.count;
    $("#drawerCount").textContent = cart.count ? `(${cart.count})` : "";
    $("#cartSubtotal").textContent = money(cart.subtotal);
    $("#cartFoot").hidden = !cart.lines.length;
    const fs = cart.freeShipping;
    $("#shipMeter").hidden = !fs || !cart.lines.length;
    if (fs) {
      $("#shipMsg").innerHTML = fs.remaining > 0
        ? `You're <strong>${money(fs.remaining)}</strong> away from free U.S. standard shipping`
        : "🎉 You've unlocked free U.S. standard shipping!";
      $("#shipBar").style.width = `${fs.progress * 100}%`;
    }
    const note = $("#cartNote");
    if (document.activeElement !== note) note.value = cart.note || "";

    $("#cartLines").innerHTML = cart.lines.length ? cart.lines.map((l) => `
      <div class="line">
        <img src="${esc(img(l.image, 200))}" alt="" loading="lazy">
        <div>
          <a class="line__title" href="#product/${esc(l.handle)}">${esc(l.title)}</a>
          ${l.variantTitle ? `<p class="line__variant">${esc(l.variantTitle)}</p>` : ""}
          ${!l.available ? '<p class="line__variant" style="color:var(--terracotta)">Now sold out — remove to continue</p>' : ""}
          <div class="line__controls">
            <div class="qty">
              <button type="button" data-line-dec="${esc(l.variantId)}" aria-label="Decrease quantity">${icon("minus")}</button>
              <span aria-live="polite">${l.quantity}</span>
              <button type="button" data-line-inc="${esc(l.variantId)}" aria-label="Increase quantity">${icon("plus")}</button>
            </div>
            <button class="link-btn" type="button" data-line-remove="${esc(l.variantId)}">Remove</button>
          </div>
        </div>
        <div class="line__price">${money(l.lineTotal)}${l.compareAt > l.price ? `<br><span class="price__was">${money(l.compareAt * l.quantity)}</span>` : ""}</div>
      </div>`).join("")
      : `<div class="drawer-empty">${icon("paw")}<p>Your cart is empty — let's find something your pup will love.</p><a class="btn btn--primary" href="#shop" data-close-drawer>Start shopping</a></div>`;
  }

  $("#cartLines").addEventListener("click", (e) => {
    const t = e.target;
    const get = (attr) => { const el = t.closest(`[${attr}]`); return el && el.getAttribute(attr); };
    const cart = Shop.getCart();
    const qtyOf = (id) => (cart.lines.find((l) => l.variantId === id) || {}).quantity || 0;
    let id;
    if ((id = get("data-line-inc"))) Shop.setQuantity(id, qtyOf(id) + 1);
    else if ((id = get("data-line-dec"))) Shop.setQuantity(id, qtyOf(id) - 1);
    else if ((id = get("data-line-remove"))) Shop.removeItem(id);
    else if (t.closest("[data-close-drawer]") || t.closest(".line__title")) closeCart();
  });
  $("#cartNote").addEventListener("input", debounce((e) => Shop.setNote(e.target.value), 300));

  if (CONFIG.checkoutMode === "custom") {
    // Custom checkout: say "Checkout Securely" instead of "on Shopify".
    $("#checkoutBtn").innerHTML = '<svg aria-hidden="true"><use href="#icon-lock"/></svg> Checkout Securely';
    // Our checkout doesn't add sales tax, so tell shoppers before they click buy.
    const taxNote = $("#cartTaxNote");
    if (taxNote) taxNote.textContent = "Shipping is calculated at checkout. Sales tax isn't charged at checkout. Any applicable taxes are paid when you receive your order.";
  }
  $("#checkoutBtn").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const cart = Shop.getCart();
    if (cart.lines.some((l) => !l.available)) { toast("Please remove sold-out items first."); return; }
    Shop.setNote($("#cartNote").value);
    const html = btn.innerHTML;
    btn.disabled = true; btn.textContent = CONFIG.checkoutMode === "custom" ? "Opening checkout…" : "Opening secure Shopify checkout…";
    try { await Shop.checkout(); }
    catch (err) { toast(esc(err.message)); btn.disabled = false; btn.innerHTML = html; }
    // Re-enable if the shopper comes back with the Back button.
    window.addEventListener("pageshow", () => { btn.disabled = false; btn.innerHTML = html; }, { once: true });
  });

  /* ---------------------------------------------------------- spotlight */
  function renderSpotlight() {
    const p = Shop.getProduct(CONFIG.spotlightHandle) || products[0];
    if (!p) return;
    const r = Shop.productPriceRange(p);
    $("#spotlightMedia").innerHTML = `<img src="${esc(img(p.images[0], 1000))}" alt="${esc(p.title)}" loading="lazy" decoding="async">`;
    $("#spotlightProduct").innerHTML = `<img src="${esc(img(p.images[0], 200))}" alt="" loading="lazy">
      <div><span class="card__cat">Spotlight</span><strong>${esc(p.title)}</strong><span class="price"><span class="price__now" style="font-size:15px">${money(r.min)}</span>${r.compareAt ? `<span class="price__was">${money(r.compareAt)}</span>` : ""}</span></div>
      <button class="btn btn--dark" type="button" data-qv="${esc(p.handle)}">Quick View</button>`;
  }

  /* ---------------------------------------------------------- newsletter */
  function wireNewsletter() {
    const form = $("#newsletterForm");
    const msg = $("#newsletterMsg");
    const nl = CONFIG.newsletter || {};
    if (nl.tags) $("#newsletterTags").value = nl.tags;
    form.addEventListener("submit", (e) => {
      const email = $("#newsletterEmail").value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        e.preventDefault(); msg.textContent = "Please enter a valid email address."; return;
      }
      if (nl.enabled === false) { e.preventDefault(); msg.textContent = "Signups are closed right now."; return; }
      Shop.trackNewsletter(email);
      msg.textContent = "Welcome to the pack! Shopify will confirm your signup in a new tab.";
      setTimeout(() => form.reset(), 100);
    });
  }

  /* ---------------------------------------------------------- toast */
  let toastTimer;
  function toast(html) {
    const t = $("#toast");
    t.innerHTML = html; t.hidden = false;
    requestAnimationFrame(() => t.classList.add("is-show"));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 3200);
  }
  function hideToast() { const t = $("#toast"); t.classList.remove("is-show"); setTimeout(() => { t.hidden = true; }, 350); }

  /* ---------------------------------------------------------- reveal */
  function wireReveal() {
    const els = $$(".reveal");
    if (!("IntersectionObserver" in window)) { els.forEach((el) => el.classList.add("is-in")); return; }
    const io = new IntersectionObserver((entries) => entries.forEach((en) => {
      if (en.isIntersecting) { en.target.classList.add("is-in"); io.unobserve(en.target); }
    }), { rootMargin: "0px 0px -8% 0px" });
    els.forEach((el) => io.observe(el));
  }

  /* ---------------------------------------------------------- boot */
  function boot() {
    renderNav();
    renderHero();
    renderCategories();
    renderPills();
    renderGrid();
    renderSpotlight();
    wireCatalog();
    wireNewsletter();
    wireReveal();
    renderCart(Shop.getCart());
    Shop.subscribe(renderCart);
    Hooks.onCatalogUpdated(() => { renderGrid(); renderSpotlight(); if (qv) renderQuickView(false); });
    $("#year").textContent = new Date().getFullYear();
    openFromHash();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
