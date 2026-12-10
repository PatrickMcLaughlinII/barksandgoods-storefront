/** Order status page: order number + email -> /api/order-status (custom checkout orders, BG-10001 style). */
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const STEPS = [["paid", "Paid"], ["sent_to_supplier", "Sent to supplier"], ["shipped", "Shipped"], ["delivered", "Delivered"]];
  const RANK = { pending_payment: -1, awaiting_payment: -1, cancelled: -2, paid: 0, sent_to_supplier: 1, shipped: 2, delivered: 3 };
  const f = $("#osForm");
  const pre = new URLSearchParams(location.search).get("order");
  if (pre) f.orderNumber.value = pre;

  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#osMsg").innerHTML = ""; $("#osResult").innerHTML = "";
    const orderNumber = f.orderNumber.value.trim().toUpperCase(); const email = f.email.value.trim();
    if (!orderNumber || !email) { $("#osMsg").innerHTML = '<div class="co-msg co-msg--err">Enter your order number and email.</div>'; return; }
    try {
      const res = await fetch("/api/order-status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderNumber, email }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.message || "Something went wrong. Please try again.");
      const rank = RANK[d.status] ?? -1;
      const tl = '<ol class="co-timeline">' + STEPS.map(([k, label], i) => '<li class="' + (rank >= i ? "done" : "") + '">' + label + "</li>").join("") + "</ol>";
      const tr = d.tracking ? "<p><strong>Tracking:</strong> " + (d.tracking.carrier ? esc(d.tracking.carrier) + " " : "") +
        (d.tracking.url ? '<a href="' + esc(d.tracking.url) + '" target="_blank" rel="noopener">' + esc(d.tracking.number) + "</a>" : esc(d.tracking.number)) + "</p>" : "";
      $("#osResult").innerHTML = '<section class="co-card"><h2>Order ' + esc(d.orderNumber) + "</h2>" +
        '<p><span class="co-status co-status--' + esc(d.status) + '">' + esc(d.statusLabel) + "</span></p>" +
        (d.status === "awaiting_payment" ? '<div class="co-msg co-msg--warn">We haven\'t received your payment yet. Use the payment details on your thank-you page, with your order number in the note.</div>' : "") +
        (rank >= -1 ? tl : "") + tr +
        "<ul>" + (d.items || []).map((i) => "<li>" + esc(i.title) + (i.variant ? " (" + esc(i.variant) + ")" : "") + " &times; " + i.quantity + "</li>").join("") + "</ul>" +
        '<p class="co-small">Placed ' + esc(new Date(d.placedAt).toLocaleString()) + " &middot; Total $" + esc(d.total) + "</p></section>";
    } catch (err) {
      $("#osMsg").innerHTML = '<div class="co-msg co-msg--err">' + esc(err.message) + "</div>";
    }
  });
})();
