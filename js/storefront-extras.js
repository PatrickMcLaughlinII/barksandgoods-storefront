/**
 * Barks & Goods — storefront extras
 * ------------------------------------------------------------------
 * Native replacements for the Shopify theme apps that can't run on a
 * site hosted outside Shopify. No outside services, no build step.
 *
 *  1. Free-shipping progress strip (uses BNG_CONFIG.freeShippingThreshold)
 *  2. Product reviews read from data/reviews.json (you edit that file)
 *  3. Email signup popup, shown once per visitor (posts to Shopify's own
 *     customer signup form, same as the Pack Club form)
 *  4. "Questions? Message us" chat-style contact widget with FAQ answers
 *  5. Google Analytics 4 loader, off until you add a measurement ID
 *
 * Every setting lives in js/shopify-config.js.
 * Loaded after shopify-hooks.js and custom-hooks.js, before app.js.
 */
(function () {
  "use strict";

  const Shop = window.BarksAndGoodsShop;
  const CONFIG = window.BNG_CONFIG || {};
  if (!Shop) return;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ESC[c]);
  const money = Shop.formatMoney;
  const icon = (name) => '<svg aria-hidden="true"><use href="#icon-' + name + '"/></svg>';
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* private browsing */ } }
  };
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const shopifyBase = "https://" + (CONFIG.storeDomain || CONFIG.myshopifyDomain);

  /* ================================================================
   * 5. Google Analytics 4 (runs first so early events are counted)
   *    Turn on by putting your ID in shopify-config.js:
   *      googleAnalyticsId: "G-XXXXXXXXXX"
   *    shopify-hooks.js already forwards view_item, add_to_cart,
   *    begin_checkout, search and sign_up to window.gtag.
   * ================================================================ */
  (function initAnalytics() {
    const id = String(CONFIG.googleAnalyticsId || "").trim();
    if (!id) return; // placeholder: GA4 is off until an ID is added
    if (!/^G-[A-Z0-9]{4,}$/i.test(id)) {
      console.warn('[Barks & Goods] googleAnalyticsId should look like "G-XXXXXXXXXX". GA4 not loaded.');
      return;
    }
    if (typeof window.gtag === "function") return; // already pasted into <head> by hand
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag("js", new Date());
    window.gtag("config", id);
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(id);
    document.head.appendChild(s);
  })();

  /* ================================================================
   * 1. Free-shipping progress strip (site-wide, under the menu bar)
   *    The cart drawer has its own meter too; both read the same
   *    threshold from BNG_CONFIG.freeShippingThreshold.
   * ================================================================ */
  function initShippingStrip() {
    const threshold = Number(CONFIG.freeShippingThreshold) || 0;
    const nav = $(".nav");
    if (!threshold || !nav) return;
    const strip = document.createElement("div");
    strip.className = "ship-strip";
    strip.id = "shipStrip";
    strip.hidden = true;
    strip.innerHTML =
      '<div class="ship-strip__inner container">' +
        '<p class="ship-strip__msg" role="status" aria-live="polite"></p>' +
        '<div class="ship-strip__bar" role="progressbar" aria-label="Progress toward free shipping" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span></span></div>' +
      '</div>';
    nav.appendChild(strip);
    const msg = $(".ship-strip__msg", strip);
    const bar = $(".ship-strip__bar", strip);
    const fill = $(".ship-strip__bar span", strip);
    let last = "";

    function render(cart) {
      const fs = cart.freeShipping;
      strip.hidden = !fs || !cart.lines.length;
      if (strip.hidden) { last = ""; return; }
      const pct = Math.round(fs.progress * 100);
      const text = fs.remaining > 0
        ? icon("truck") + "<span>You're <strong>" + money(fs.remaining) + "</strong> away from free U.S. standard shipping</span>"
        : icon("truck") + "<span>You've unlocked <strong>free U.S. standard shipping</strong>!</span>";
      if (text !== last) { msg.innerHTML = text; last = text; } // don't spam screen readers
      strip.classList.toggle("is-done", fs.remaining <= 0);
      fill.style.width = pct + "%";
      bar.setAttribute("aria-valuenow", String(pct));
    }
    render(Shop.getCart());
    Shop.subscribe(render);
  }

  /* ================================================================
   * 2. Reviews from data/reviews.json
   *    No reviews are made up: the file ships empty, so every product
   *    shows "Be the first to review" until you add real ones.
   * ================================================================ */
  const R = (CONFIG.reviews || {});
  const reviews = { loaded: false, byHandle: new Map(), all: [] };

  function cleanReview(r) {
    if (!r || typeof r !== "object") return null;
    const rating = Math.round(Number(r.rating));
    const body = String(r.body || "").trim();
    const name = String(r.name || "").trim();
    if (!(rating >= 1 && rating <= 5) || !body || !name) return null;
    return {
      product: String(r.product || "").trim(),
      name: name.slice(0, 60),
      rating,
      title: String(r.title || "").trim().slice(0, 120),
      body: body.slice(0, 2000),
      date: String(r.date || "").trim(),
      verified: r.verified === true
    };
  }

  function summary(handle) {
    const list = reviews.byHandle.get(handle) || [];
    const count = list.length;
    const avg = count ? list.reduce((s, r) => s + r.rating, 0) / count : 0;
    return { list, count, avg };
  }

  function starsHtml(avg, size) {
    const pct = Math.max(0, Math.min(100, (avg / 5) * 100));
    return '<span class="stars' + (size ? " stars--" + size : "") + '" aria-hidden="true"><span class="stars__fill" style="width:' + pct + '%">★★★★★</span>★★★★★</span>';
  }

  function fmtDate(d) {
    const t = Date.parse(d);
    if (!d || isNaN(t)) return "";
    return new Date(t).toLocaleDateString(CONFIG.locale || "en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
  }

  function writeReviewHref(product) {
    const email = (CONFIG.contact && CONFIG.contact.email) || "";
    if (!email) return "";
    const subject = "Review: " + (product ? product.title : "Barks & Goods");
    const body = "Thanks for reviewing! Please fill this in:\n\nYour first name (shown on the review): \nYour star rating (1 to 5): \nReview title: \nYour review: \n";
    return "mailto:" + email + "?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(body);
  }

  function reviewsBlockHtml(handle) {
    const product = Shop.getProduct(handle);
    const s = summary(handle);
    const href = writeReviewHref(product);
    const writeBtn = href ? '<a class="btn btn--ghost btn--sm" href="' + esc(href) + '">Write a review</a>' : "";
    if (!reviews.loaded) return '<p class="muted small">Loading reviews…</p>';
    if (!s.count) {
      return '<div class="reviews__empty">' + starsHtml(0, "lg") +
        '<p><strong>No reviews yet.</strong> Be the first to review this product.</p>' + writeBtn + '</div>';
    }
    const items = s.list.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).map((r) =>
      '<li class="review">' +
        '<div class="review__head">' + starsHtml(r.rating) + '<span class="sr-only">' + r.rating + ' out of 5 stars</span>' +
          (r.title ? '<strong class="review__title">' + esc(r.title) + '</strong>' : "") + '</div>' +
        '<p class="review__body">' + esc(r.body) + '</p>' +
        '<p class="review__meta">' + esc(r.name) + (r.verified ? ' · <span class="review__verified">Verified buyer</span>' : "") +
          (fmtDate(r.date) ? " · " + esc(fmtDate(r.date)) : "") + '</p>' +
      '</li>').join("");
    return '<div class="reviews__summary">' + starsHtml(s.avg, "lg") +
        '<p><strong>' + s.avg.toFixed(1) + '</strong> out of 5 · ' + s.count + ' review' + (s.count === 1 ? "" : "s") + '</p>' + writeBtn + '</div>' +
      '<ul class="reviews__list">' + items + '</ul>';
  }

  function cardStarsHtml(handle) {
    const s = summary(handle);
    if (!s.count) return "";
    return starsHtml(s.avg) + '<span class="card__stars-count">(' + s.count + ')<span class="sr-only"> reviews, average ' + s.avg.toFixed(1) + ' out of 5</span></span>';
  }

  function fillReviewSlots(root) {
    if (R.enabled === false) return;
    $$("[data-reviews-for]", root).forEach((el) => {
      el.innerHTML = '<h3 class="reviews__heading">Customer reviews</h3>' + reviewsBlockHtml(el.getAttribute("data-reviews-for"));
      el.hidden = false;
    });
    if (!reviews.loaded) return;
    $$("[data-stars-for]", root).forEach((el) => {
      const html = cardStarsHtml(el.getAttribute("data-stars-for"));
      if (el.innerHTML !== html) el.innerHTML = html;
      el.hidden = !html;
    });
  }

  function initReviews() {
    if (R.enabled === false) return;
    const src = R.source || "data/reviews.json";
    const done = (list) => {
      reviews.all = list.map(cleanReview).filter(Boolean);
      reviews.byHandle = new Map();
      reviews.all.forEach((r) => {
        if (!reviews.byHandle.has(r.product)) reviews.byHandle.set(r.product, []);
        reviews.byHandle.get(r.product).push(r);
      });
      reviews.loaded = true;
      fillReviewSlots(document);
    };
    if (location.protocol === "file:") {
      // Browsers block reading data files from a double-clicked page.
      // Use start-preview.bat (or the live site) to see reviews.
      done([]);
    } else {
      fetch(src, { cache: "no-cache" })
        .then((res) => { if (!res.ok) throw new Error("HTTP " + res.status); return res.json(); })
        .then((json) => done(Array.isArray(json) ? json : (json && Array.isArray(json.reviews) ? json.reviews : [])))
        .catch((err) => { console.warn("[Barks & Goods] Could not load " + src + ":", err.message); done([]); });
    }
    // app.js redraws product cards and Quick View often; fill new slots as they appear.
    const mo = new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) {
        if (n.nodeType === 1 && (n.matches("[data-reviews-for],[data-stars-for]") || n.querySelector("[data-reviews-for],[data-stars-for]"))) {
          fillReviewSlots(n.parentNode || document);
          return;
        }
      }
    });
    const start = () => mo.observe(document.body, { childList: true, subtree: true });
    if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
  }

  /* ================================================================
   * 3. Email signup popup (once per visitor) + shared form handling
   *    Posts to Shopify's built-in customer signup (form_type=customer),
   *    exactly like a Shopify theme's newsletter form. New subscribers
   *    appear in Shopify admin > Customers with email marketing on,
   *    tagged with BNG_CONFIG.newsletter.tags.
   * ================================================================ */
  const NL = CONFIG.newsletter || {};
  const POP = CONFIG.newsletterPopup || {};
  const SEEN_KEY = "barksandgoods_popup_seen_v1";
  const SUBSCRIBED_KEY = "barksandgoods_subscribed_v1";

  function signupFormHtml(id) {
    return '<form class="signup-form" id="' + id + '" method="post" action="' + esc(shopifyBase) + '/contact#newsletter" target="_blank" novalidate data-signup>' +
      '<input type="hidden" name="form_type" value="customer">' +
      '<input type="hidden" name="utf8" value="✓">' +
      '<input type="hidden" name="contact[tags]" value="' + esc(NL.tags || "newsletter") + '">' +
      '<label class="sr-only" for="' + id + 'Email">Email address</label>' +
      '<input id="' + id + 'Email" name="contact[email]" type="email" placeholder="you@example.com" required autocomplete="email">' +
      '<button class="btn btn--primary" type="submit">Join the Club</button>' +
      '<p class="signup-form__msg" role="status" aria-live="polite"></p>' +
    '</form>';
  }

  // Validation + tracking for popup signup forms. (The Pack Club form is handled by app.js.)
  document.addEventListener("submit", (e) => {
    const form = e.target.closest("[data-signup]");
    if (!form) return;
    const input = $('input[type="email"]', form);
    const msg = $(".signup-form__msg", form);
    const email = input.value.trim();
    if (!EMAIL_RE.test(email)) {
      e.preventDefault(); msg.textContent = "Please enter a valid email address."; input.focus(); return;
    }
    if (NL.enabled === false) { e.preventDefault(); msg.textContent = "Signups are closed right now."; return; }
    Shop.trackNewsletter(email);
    store.set(SUBSCRIBED_KEY, "1");
    msg.textContent = "Welcome to the pack! Shopify will confirm your signup in a new tab.";
    setTimeout(() => form.reset(), 100);
    if (form.closest("#signupPopup")) setTimeout(closePopup, 2500);
  });
  // Someone who joins through the Pack Club form never sees the popup.
  document.addEventListener("barksandgoods:newsletter_signup", () => store.set(SUBSCRIBED_KEY, "1"));

  let popup = null;
  let popupLastFocus = null;

  function buildPopup() {
    popup = document.createElement("dialog");
    popup.className = "signup-pop";
    popup.id = "signupPopup";
    popup.setAttribute("aria-labelledby", "signupPopTitle");
    popup.setAttribute("aria-describedby", "signupPopDesc");
    popup.innerHTML =
      '<button class="icon-btn signup-pop__close" type="button" data-close-popup aria-label="Close signup">' + icon("close") + '</button>' +
      '<div class="signup-pop__badge" aria-hidden="true">' + icon("paw") + '</div>' +
      '<p class="eyebrow">The Pack Club</p>' +
      '<h2 id="signupPopTitle">' + esc(POP.title || "Join the pack") + '</h2>' +
      '<p id="signupPopDesc" class="signup-pop__text">' + esc(POP.text || "New goods, restocks and members-first deals, a few times a month. No spam.") + '</p>' +
      signupFormHtml("popupSignup") +
      '<p class="signup-pop__fine">By signing up you agree to get marketing emails from Barks &amp; Goods. Unsubscribe any time.</p>' +
      '<button class="link-btn signup-pop__no" type="button" data-close-popup>No thanks</button>';
    document.body.appendChild(popup);
    popup.addEventListener("click", (e) => { if (e.target === popup || e.target.closest("[data-close-popup]")) closePopup(); });
    popup.addEventListener("close", () => {
      document.body.classList.remove("is-locked");
      if (popupLastFocus && popupLastFocus.focus) popupLastFocus.focus();
    });
  }

  function openPopup() {
    if (store.get(SEEN_KEY) || store.get(SUBSCRIBED_KEY)) return;
    // Never interrupt someone who is shopping in the cart, Quick View or chat.
    if (document.body.classList.contains("is-locked") || $("dialog[open]") || (chat && chat.isOpen())) { schedulePopup(15); return; }
    store.set(SEEN_KEY, String(Date.now()));
    if (!popup) buildPopup();
    popupLastFocus = document.activeElement;
    if (typeof popup.showModal === "function") popup.showModal(); else popup.setAttribute("open", "");
    document.body.classList.add("is-locked");
    setTimeout(() => { const i = $("#popupSignupEmail"); if (i) i.focus(); }, 50);
  }

  function closePopup() {
    if (!popup) return;
    if (popup.open) { if (typeof popup.close === "function") popup.close(); else { popup.removeAttribute("open"); document.body.classList.remove("is-locked"); } }
  }

  let popupTimer = null;
  function schedulePopup(seconds) {
    clearTimeout(popupTimer);
    popupTimer = setTimeout(openPopup, Math.max(1, seconds) * 1000);
  }

  function initPopup() {
    if (POP.enabled === false || NL.enabled === false) return;
    if (store.get(SEEN_KEY) || store.get(SUBSCRIBED_KEY)) return;
    // Handy for testing: add ?popup to the address to see it right away.
    if (/[?&]popup\b/.test(location.search)) { schedulePopup(1); return; }
    schedulePopup(Number(POP.delaySeconds) || 25);
  }

  /* ================================================================
   * 4. "Questions? Message us" widget
   *    Contact options come only from BNG_CONFIG.contact and the FAQ
   *    already on the page. The form posts to the Shopify store's own
   *    contact form (form_type=contact), which emails the store the
   *    same way the Shopify theme's Contact page does.
   * ================================================================ */
  const C = CONFIG.contact || {};
  let chat = null;

  function initChat() {
    if (C.widget === false) return;
    const email = C.email || "";
    const faqs = $$("#faq details").map((d) => ({ q: ($("summary", d) || {}).textContent || "", a: ($("p", d) || {}).innerHTML || "" }))
      .filter((f) => f.q && f.a);
    const useShopifyForm = C.shopifyContactForm !== false;

    const root = document.createElement("div");
    root.className = "chat";
    root.innerHTML =
      '<button class="chat__launcher" type="button" aria-expanded="false" aria-controls="chatPanel">' +
        '<svg aria-hidden="true" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" d="M4 5h16v11H9l-5 4z"/></svg>' +
        '<span class="chat__label">Questions? Message us</span>' +
      '</button>' +
      '<section class="chat__panel" id="chatPanel" role="dialog" aria-modal="false" aria-labelledby="chatTitle" hidden>' +
        '<header class="chat__head">' +
          '<div><p class="chat__kicker">Barks &amp; Goods</p><h2 id="chatTitle">How can we help?</h2>' +
          '<p class="chat__sub">Check the quick answers, or send us a message.</p></div>' +
          '<button class="icon-btn chat__close" type="button" data-chat-close aria-label="Close messages">' + icon("close") + '</button>' +
        '</header>' +
        '<div class="chat__body">' +
          (faqs.length ? '<h3 class="chat__h">Quick answers</h3><div class="chat__faq">' + faqs.map((f) =>
            '<details><summary>' + esc(f.q) + '</summary><p>' + f.a + '</p></details>').join("") + '</div>' : "") +
          '<h3 class="chat__h">Send us a message</h3>' +
          (useShopifyForm
            ? '<form class="chat__form" id="chatForm" method="post" action="' + esc(shopifyBase) + '/contact#contact_form" target="_blank" novalidate>' +
                '<input type="hidden" name="form_type" value="contact">' +
                '<input type="hidden" name="utf8" value="✓">' +
                '<input type="hidden" name="contact[source]" value="custom storefront chat widget">' +
                '<label for="chatName">Name</label><input id="chatName" name="contact[name]" type="text" autocomplete="name" required maxlength="80">' +
                '<label for="chatEmail">Email</label><input id="chatEmail" name="contact[email]" type="email" autocomplete="email" required>' +
                '<label for="chatMsg">Message</label><textarea id="chatMsg" name="contact[body]" rows="3" required maxlength="2000" placeholder="Sizing, an order, shipping… ask away."></textarea>' +
                '<button class="btn btn--primary btn--block" type="submit">Send message</button>' +
                '<p class="chat__msg" role="status" aria-live="polite"></p>' +
              '</form>'
            : "") +
          (email ? '<a class="chat__email" href="mailto:' + esc(email) + '?subject=' + encodeURIComponent("Question for Barks & Goods") + '">' +
              '<svg aria-hidden="true" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/></g></svg>' +
              '<span>Or email us directly<br><strong>' + esc(email) + '</strong></span></a>' : "") +
        '</div>' +
      '</section>';
    document.body.appendChild(root);

    const btn = $(".chat__launcher", root);
    const panel = $(".chat__panel", root);
    let open = false;

    function setOpen(next, focusBack) {
      open = next;
      panel.hidden = !open;
      root.classList.toggle("is-open", open);
      btn.setAttribute("aria-expanded", String(open));
      if (open) setTimeout(() => { const first = $("summary, input:not([type=hidden])", panel); if (first) first.focus(); }, 30);
      else if (focusBack !== false) btn.focus();
    }
    btn.addEventListener("click", () => setOpen(!open));
    root.addEventListener("click", (e) => { if (e.target.closest("[data-chat-close]")) setOpen(false); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && open) setOpen(false); });
    document.addEventListener("click", (e) => { if (open && !root.contains(e.target)) setOpen(false, false); });

    const form = $("#chatForm", root);
    if (form) form.addEventListener("submit", (e) => {
      const msg = $(".chat__msg", form);
      const name = $("#chatName", form).value.trim();
      const em = $("#chatEmail", form).value.trim();
      const body = $("#chatMsg", form).value.trim();
      const bad = !name ? "#chatName" : !EMAIL_RE.test(em) ? "#chatEmail" : !body ? "#chatMsg" : null;
      if (bad) {
        e.preventDefault();
        msg.textContent = bad === "#chatEmail" ? "Please enter a valid email so we can reply." : "Please fill in your name, email and message.";
        $(bad, form).focus();
        return;
      }
      msg.innerHTML = "Thanks! Your message is opening on our Shopify store in a new tab." +
        (email ? ' If nothing opens, <a href="mailto:' + esc(email) + '">email us</a>.' : "");
      setTimeout(() => form.reset(), 100);
    });

    chat = { isOpen: () => open, open: () => setOpen(true), close: () => setOpen(false) };
    window.BarksAndGoodsChat = chat;
  }

  /* ================================================================
   * Boot
   * ================================================================ */
  window.BarksAndGoodsExtras = Object.freeze({
    reviews: { summary, refresh: () => fillReviewSlots(document) },
    openSignupPopup: () => { try { localStorage.removeItem(SEEN_KEY); } catch (_) {} openPopup(); }
  });

  initReviews();
  function boot() {
    initShippingStrip();
    initChat();
    initPopup();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
