/**
 * Thank-you page: shows the order and HOW TO PAY for the method the customer picked.
 * Data comes from /api/order-confirmation (needs the secret "t" from the link), so bank details are
 * never in a public file. Manual link methods (Venmo, Cash App, PayPal) share one block: renderLinkPay().
 */
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const params = new URLSearchParams(location.search);
  const order = params.get("order") || "";
  const token = params.get("t") || "";
  const box = $("#tyBody");
  let polls = 0;

  function copyBtn(text, label) {
    return '<button class="btn btn--dark" type="button" data-copy="' + esc(text) + '">' + esc(label) + "</button>";
  }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-copy]");
    if (!b) return;
    const text = b.getAttribute("data-copy");
    try { await navigator.clipboard.writeText(text); }
    catch (_) { const t = document.createElement("textarea"); t.value = text; document.body.appendChild(t); t.select(); try { document.execCommand("copy"); } catch (__) { /* */ } t.remove(); }
    const old = b.textContent; b.textContent = "Copied!"; setTimeout(() => { b.textContent = old; }, 1600);
  });

  function qrSvg(url) {
    try {
      if (typeof window.qrcode !== "function") return "";
      const q = window.qrcode(0, "M"); q.addData(url); q.make();
      return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true, alt: "QR code to pay" });
    } catch (_) { return ""; }
  }

  /* ---- Venmo / Cash App / PayPal (one shared block) ---- */
  function renderLinkPay(p) {
    const qr = qrSvg(p.url);
    const fallbackImg = '<img src="assets/' + esc(p.method) + '-qr.png" alt="QR code to pay with ' + esc(p.label) + '" onerror="this.parentNode.style.display=\'none\'">';
    return '<section class="co-card co-paybox">' +
      "<h2>Pay " + esc("$" + p.amount) + " with " + esc(p.label) + "</h2>" +
      (p.configured ? "" : '<div class="co-msg co-msg--warn">Store setup not finished: the ' + esc(p.label) + " handle is still a placeholder. Please contact us before paying.</div>") +
      '<p class="co-small" style="margin:0">Your order number</p><div class="co-big">' + esc(p.reference) + "</div>" +
      copyBtn(p.reference, "Copy order number") +
      (p.prefillsNote
        ? '<p><strong>Include your order number in the note.</strong> The button below fills it in for you; please check it\'s there before you send.</p>'
        : '<p><strong>Paste this in the payment note.</strong> ' + esc(p.label) + " doesn't always fill in the note from a link, so copy the order number above and paste it in.</p>") +
      '<a class="btn btn--primary" href="' + esc(p.url) + '" target="_blank" rel="noopener">Open ' + esc(p.label) + " to pay $" + esc(p.amount) + "</a>" +
      '<div><div class="co-qr">' + (qr || fallbackImg) + '</div><p class="co-small">On a computer? Scan this with your phone camera.</p></div>' +
      '<p class="co-small">Paying to <strong>' + esc(p.handle) + '</strong>. Link not working? <a href="' + esc(p.profileUrl) + '" target="_blank" rel="noopener">Open our ' + esc(p.label) + " profile</a> and send $" + esc(p.amount) + " with the note " + esc(p.note) + ".</p>" +
      "</section>";
  }

  /* ---- Bank transfer ---- */
  function renderBankPay(p) {
    const row = (k, v, copy) => "<tr><th>" + esc(k) + "</th><td>" + esc(v) + (copy ? " " + '<button type="button" class="btn btn--ghost" style="padding:2px 10px;font-size:12px" data-copy="' + esc(v) + '">Copy</button>' : "") + "</td></tr>";
    return '<section class="co-card">' +
      "<h2>Pay $" + esc(p.amount) + " by bank transfer</h2>" +
      (p.configured ? "" : '<div class="co-msg co-msg--warn">Store setup not finished: these bank details are placeholders. Please contact us before sending money.</div>') +
      "<p>Send the total from your bank's app or website (ACH transfer or Zelle-style bank transfer). Use your order number as the reference or memo so we can match it.</p>" +
      '<table class="co-bank">' + row("Amount", "$" + p.amount, true) + row("Reference / memo", p.reference, true) + row("Account name", p.accountName, true) +
      row("Bank", p.bankName) + row("Routing number", p.routingNumber, true) + row("Account number", p.accountNumber, true) + (p.accountType ? row("Account type", p.accountType) : "") + "</table>" +
      '<p class="co-small">Transfers usually take 1 to 3 business days. We ship once the money arrives.</p></section>';
  }

  function renderCard(p, d) {
    if (d.status === "pending_payment") {
      return '<section class="co-card"><h2>Confirming your card payment…</h2><p>This usually takes a few seconds. This page updates by itself.</p></section>';
    }
    return '<section class="co-card"><h2>Payment received</h2><p>Your card payment went through. You\'ll get the tracking number once it ships.</p></section>';
  }

  function render(d) {
    const p = d.payment || {};
    const pay = p.kind === "link" ? renderLinkPay(p) : p.kind === "bank" ? renderBankPay(p) : renderCard(p, d);
    const items = (d.items || []).map((i) => "<li>" + esc(i.title) + (i.variant ? " (" + esc(i.variant) + ")" : "") + " &times; " + i.quantity + " &mdash; $" + esc(i.lineTotal) + "</li>").join("");
    const awaiting = d.status === "awaiting_payment";
    box.innerHTML =
      "<h1>Thank you! Your order is in.</h1>" +
      '<p>Order <strong>' + esc(d.orderNumber) + '</strong> &middot; <span class="co-status co-status--' + esc(d.status) + '">' + esc(d.statusLabel) + "</span></p>" +
      pay +
      '<section class="co-card"><h2>What happens next</h2><ol class="co-steps">' +
      (awaiting ? "<li>Send your payment using the details above, with your order number in the note.</li><li>We confirm the payment (usually within one business day).</li>" : "") +
      "<li>We pass your order to our warehouse to pack and ship.</li><li>You can check the status and tracking any time on the <a href=\"order-status.html?order=" + encodeURIComponent(d.orderNumber) + "\">order status page</a> with your order number and email.</li></ol></section>" +
      '<section class="co-card"><h2>Your order</h2><ul>' + items + "</ul>" +
      '<div class="co-totals"><div><span>Subtotal</span><span>$' + esc(d.subtotal) + "</span></div><div><span>Shipping</span><span>$" + esc(d.shipping) + '</span></div><div class="co-grand"><span>Total</span><span>$' + esc(d.total) + "</span></div></div>" +
      '<p class="co-taxnote"><span class="co-taxnote__i" aria-hidden="true">i</span><span>Sales tax isn&rsquo;t charged at checkout. Any applicable taxes are paid when you receive your order.</span></p>' +
      '<p class="co-small">Confirmation for ' + esc(d.email) + ". Save this page's link: it shows your payment details again.</p></section>";
    if (d.status === "pending_payment" && polls < 10) { polls++; setTimeout(load, 4000); }
  }

  async function load() {
    try {
      const res = await fetch("/api/order-confirmation?order=" + encodeURIComponent(order) + "&t=" + encodeURIComponent(token), { headers: { Accept: "application/json" } });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message || "We couldn't load that order.");
      try { localStorage.removeItem("barksandgoods_cart_v1"); } catch (_) { /* */ }
      render(d);
    } catch (e) {
      box.innerHTML = '<h1>Thank you!</h1><div class="co-msg co-msg--err">' + esc(e.message) + '</div><p>If you placed an order, check it on the <a href="order-status.html">order status page</a>.</p>';
    }
  }
  load();
})();
