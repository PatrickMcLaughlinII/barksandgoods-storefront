/**
 * Orders admin (admin.html). Every request sends "Authorization: Bearer <ADMIN_TOKEN>".
 * The token is kept in sessionStorage (this tab only) and never put in the page or the URL.
 */
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const KEY = "bg_admin_token";
  let token = sessionStorage.getItem(KEY) || "";
  const fmt = (iso) => { try { return new Date(iso).toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" }) + " CT"; } catch (_) { return iso; } };
  const msg = (html, kind) => { $("#adMsg").innerHTML = html ? '<div class="co-msg co-msg--' + (kind || "ok") + '">' + html + "</div>" : ""; };

  async function api(path, opts) {
    const res = await fetch("/api/admin/" + path, { ...(opts || {}), headers: { Authorization: "Bearer " + token, Accept: "application/json" } });
    if (res.status === 401 || res.status === 503) {
      let d = {}; try { d = await res.json(); } catch (_) { /* */ }
      if (res.status === 401) { signOut(); throw new Error("Wrong or missing admin token."); }
      throw new Error(d.message || "Not configured.");
    }
    return res;
  }
  async function apiJson(path, opts) {
    const res = await api(path, opts);
    const d = await res.json();
    if (!res.ok) throw new Error(d.message || "Request failed (" + res.status + ")");
    return d;
  }

  function signOut() { token = ""; sessionStorage.removeItem(KEY); $("#adApp").hidden = true; $("#adLogout").hidden = true; $("#adLogin").hidden = false; }

  async function start() {
    try {
      const s = await apiJson("status");
      $("#adLogin").hidden = true; $("#adApp").hidden = false; $("#adLogout").hidden = false;
      $("#adStatus").innerHTML = "Payment methods: <strong>" + esc(s.paymentMethods.join(", ")) + "</strong> &middot; Stripe: " + (s.stripe ? "on" : "<strong>not set up</strong>") +
        " &middot; CJ: " + (s.cj.keySet ? (s.cj.dryRun ? "<strong>dry run</strong> (nothing is sent)" : "<strong>LIVE</strong>") : "no key (dry run)") + (s.cj.autoPay ? ", auto-pay ON" : ", you pay each order in CJ") +
        " &middot; Alerts: " + (s.alerts.length ? esc(s.alerts.join(", ")) : "none set up");
      await loadList();
      const m = location.hash.match(/order=(BG-\d+)/i);
      if (m) showOrder(m[1].toUpperCase());
    } catch (e) { $("#adLoginMsg").innerHTML = '<div class="co-msg co-msg--err">' + esc(e.message) + "</div>"; }
  }

  async function loadList() {
    const f = $("#adFilter").value;
    const d = await apiJson("orders" + (f ? "?status=" + encodeURIComponent(f) : ""));
    $("#adRows").innerHTML = d.orders.length ? d.orders.map((o) => '<tr data-num="' + esc(o.orderNumber) + '">' +
      "<td><strong>" + esc(o.orderNumber) + "</strong></td><td>" + esc(fmt(o.createdAt)) + "</td><td>" + esc(o.customer) + '<br><span class="co-small">' + esc(o.email) + "</span></td>" +
      "<td>" + esc(o.paymentMethod) + "</td><td>$" + esc(o.total) + '</td><td><span class="co-status co-status--' + esc(o.status) + '">' + esc(o.status.replace(/_/g, " ")) + "</span></td>" +
      "<td>" + esc(o.cjStatus) + (o.cjOrderId ? '<br><span class="co-small">' + esc(o.cjOrderId) + "</span>" : "") + (o.cjLastError ? '<br><span class="co-small" style="color:#b00020">' + esc(o.cjLastError.slice(0, 120)) + "</span>" : "") + "</td>" +
      "<td>" + (o.status === "awaiting_payment" ? '<button data-act="mark-paid">Mark paid</button>' : "") +
      ((o.status === "paid" || o.status === "sent_to_supplier") && o.cjStatus !== "created" ? '<button data-act="retry-cj">Retry CJ</button>' : "") +
      '<button data-act="view">Details</button></td></tr>').join("") : '<tr><td colspan="8" class="co-small">No orders here.</td></tr>';
  }

  async function showOrder(num) {
    const d = await apiJson("orders/" + encodeURIComponent(num));
    const o = d.order;
    document.querySelectorAll("#adRows tr").forEach((tr) => tr.classList.toggle("ad-sel", tr.getAttribute("data-num") === num));
    const el = $("#adDetail"); el.hidden = false;
    el.innerHTML = "<h2>" + esc(o.order_number) + " &middot; $" + (o.total_cents / 100).toFixed(2) + " &middot; " + esc(o.payment_method) + "</h2>" +
      "<p><strong>" + esc(o.customer_name) + "</strong> &middot; " + esc(o.email) + (o.phone ? " &middot; " + esc(o.phone) : "") + "<br>" +
      esc(o.address1) + (o.address2 ? ", " + esc(o.address2) : "") + ", " + esc(o.city) + ", " + esc(o.state) + " " + esc(o.zip) + "</p>" +
      (o.note ? "<p><em>Note:</em> " + esc(o.note) + "</p>" : "") +
      "<ul>" + d.items.map((i) => "<li>" + esc(i.title) + (i.variant_title ? " (" + esc(i.variant_title) + ")" : "") + " &times; " + i.quantity + " @ $" + (i.unit_price_cents / 100).toFixed(2) +
        ' <span class="co-small">CJ: ' + esc(i.cj_vid || i.cj_sku || "not mapped") + "</span></li>").join("") + "</ul>" +
      "<p>Status: <strong>" + esc(o.status) + "</strong> &middot; CJ: " + esc(o.cj_status) + (o.cj_order_id ? " (" + esc(o.cj_order_id) + ")" : "") +
      (o.tracking_number ? " &middot; Tracking: " + esc(o.tracking_number) : "") + "</p>" +
      "<h3>History</h3><div class=\"ad-pre\">" + d.events.map((e) => esc(fmt(e.created_at) + "  " + e.type + "  " + (e.message || ""))).join("\n") + "</div>";
  }

  async function act(num, action) {
    if (action === "mark-paid" && !confirm("Mark " + num + " as PAID? Only do this after you've checked the money arrived. It will then be sent to CJ.")) return;
    msg("Working…", "warn");
    try {
      const d = await apiJson("orders/" + encodeURIComponent(num) + "/" + action, { method: "POST" });
      const cj = d.cj;
      let text = esc(d.message || "Done.");
      if (cj) text += " CJ: " + (cj.dryRun ? "dry run (nothing sent)" : cj.cjOrderId ? "order " + esc(cj.cjOrderId) : cj.skipped ? esc(cj.message || "skipped") : "<strong>failed</strong>: " + esc(cj.message || cj.error));
      msg(text, cj && cj.ok === false && !cj.skipped ? "err" : "ok");
      await loadList(); await showOrder(num);
    } catch (e) { msg(esc(e.message), "err"); }
  }

  $("#adLoginForm").addEventListener("submit", (e) => { e.preventDefault(); token = $("#adToken").value.trim(); $("#adToken").value = ""; sessionStorage.setItem(KEY, token); $("#adLoginMsg").innerHTML = ""; start(); });
  $("#adLogout").addEventListener("click", signOut);
  $("#adFilter").addEventListener("change", () => loadList().catch((e) => msg(esc(e.message), "err")));
  $("#adRefresh").addEventListener("click", () => loadList().catch((e) => msg(esc(e.message), "err")));
  $("#adSync").addEventListener("click", async () => {
    msg("Asking CJ for tracking…", "warn");
    try { const res = await api("sync-tracking", { method: "POST" }); const d = await res.json(); msg(d.ok ? "Checked " + d.checked + " orders, updated " + d.updated + "." + (d.errors && d.errors.length ? " Errors: " + esc(d.errors.join("; ")) : "") : esc(d.message), d.ok ? "ok" : "err"); await loadList(); }
    catch (e) { msg(esc(e.message), "err"); }
  });
  $("#adCsv").addEventListener("click", async () => {
    try {
      const res = await api("orders.csv");
      if (!res.ok) throw new Error("Download failed (" + res.status + ")");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a"); a.href = url; a.download = "barksandgoods-orders-" + new Date().toISOString().slice(0, 10) + ".csv";
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { msg(esc(e.message), "err"); }
  });
  $("#adRows").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]"); if (!b) return;
    const num = b.closest("tr").getAttribute("data-num");
    if (b.getAttribute("data-act") === "view") { location.hash = "order=" + num; showOrder(num).catch((er) => msg(esc(er.message), "err")); }
    else act(num, b.getAttribute("data-act"));
  });
  if (token) start();
})();
