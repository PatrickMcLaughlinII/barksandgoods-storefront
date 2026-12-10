#!/usr/bin/env node
/**
 * Smoke test for the custom checkout against a running site.
 *   node tools/smoke-checkout.mjs http://localhost:8788 [--mark-paid]
 *   node tools/smoke-checkout.mjs https://barksandgoods.pages.dev
 * Places test orders named "TEST ORDER" (bank, and Venmo with --mark-paid), checks order status, admin auth,
 * Stripe-without-key, and that private files are not served. Reads the admin token from .admin-token.txt and never prints it.
 * Prints the test order numbers so they can be deleted afterwards.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = (process.argv[2] || "http://localhost:8788").replace(/\/+$/, "");
const markPaid = process.argv.includes("--mark-paid");
const token = fs.existsSync(path.join(ROOT, ".admin-token.txt")) ? fs.readFileSync(path.join(ROOT, ".admin-token.txt"), "utf8").trim() : "";
const products = JSON.parse(fs.readFileSync(path.join(ROOT, "api", "products.json"), "utf8")).products;
const variant = products.flatMap((p) => p.variants).find((v) => v.available);
const results = []; const created = [];
const check = (name, ok, info = "") => { results.push({ name, ok: !!ok, info }); };
const j = async (r) => { try { return await r.json(); } catch { return {}; } };
const customer = { email: "test-order@example.com", name: "TEST ORDER", address1: "1 Test St", city: "Austin", state: "TX", zip: "78701", country: "US" };
const order = (paymentMethod) => fetch(base + "/api/orders", { method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ items: [{ variantId: String(variant.id), quantity: 1, price: variant.price }], customer, shippingMethod: "standard", paymentMethod, note: "TEST ORDER - delete me" }) });

let r = await fetch(base + "/"); let t = await r.text();
check("home page 200 + new email", r.status === 200 && t.includes("pmclaughlin729@gmail.com"), "status " + r.status);
r = await fetch(base + "/checkout.html"); t = await r.text(); check("checkout.html 200", r.status === 200 && t.includes("How would you like to pay"), "status " + r.status);
r = await fetch(base + "/api/checkout-config"); let d = await j(r);
check("five payment options", (d.methods || []).length === 5, (d.methods || []).map((m) => m.label).join(", "));
r = await order("bank"); d = await j(r);
check("bank order created", r.status === 201 && d.payment && d.payment.kind === "bank", d.orderNumber || d.message);
const bankNo = d.orderNumber; if (bankNo) created.push(bankNo);
if (bankNo) {
  r = await fetch(base + d.thankYouUrl.replace("/thank-you.html", "/api/order-confirmation")); const c = await j(r);
  check("confirmation shows bank details for this order", r.status === 200 && c.payment && c.payment.kind === "bank" && !!c.payment.routingNumber, "configured=" + (c.payment && c.payment.configured));
  r = await fetch(base + "/api/order-status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderNumber: bankNo, email: customer.email }) }); const s = await j(r);
  check("order-status finds it by number + email", r.status === 200 && s.status === "awaiting_payment", s.statusLabel || s.message);
  r = await fetch(base + "/api/order-status", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderNumber: bankNo, email: "wrong@example.com" }) });
  check("order-status wrong email -> 404", r.status === 404, "status " + r.status);
}
r = await fetch(base + "/api/admin/orders"); check("admin without token -> 401", r.status === 401, "status " + r.status);
r = await fetch(base + "/api/admin/orders", { headers: { Authorization: "Bearer wrong-wrong-wrong-wrong" } }); check("admin wrong token -> 401", r.status === 401, "status " + r.status);
if (token) {
  r = await fetch(base + "/api/admin/orders?status=awaiting_payment", { headers: { Authorization: "Bearer " + token } }); d = await j(r);
  check("admin with token lists the order", r.status === 200 && (d.orders || []).some((o) => o.orderNumber === bankNo), (d.orders || []).length + " awaiting");
  r = await fetch(base + "/api/admin/status", { headers: { Authorization: "Bearer " + token } }); d = await j(r);
  check("admin status", r.status === 200, JSON.stringify(d));
}
if (markPaid && token) {
  r = await order("venmo"); d = await j(r); const vNo = d.orderNumber; if (vNo) created.push(vNo);
  check("venmo order created with pay link", r.status === 201 && /^https:\/\/venmo\.com\//.test(d.payment && d.payment.url), d.payment && d.payment.url);
  r = await fetch(base + "/api/admin/orders/" + vNo + "/mark-paid", { method: "POST", headers: { Authorization: "Bearer " + token } }); d = await j(r);
  check("admin mark-paid -> paid + CJ handoff", r.status === 200 && d.changed === true, "cj=" + JSON.stringify(d.cj && { ok: d.cj.ok, dryRun: d.cj.dryRun, error: d.cj.error, problems: d.cj.problems && d.cj.problems.length }));
  r = await fetch(base + "/api/admin/orders/" + vNo + "/mark-paid", { method: "POST", headers: { Authorization: "Bearer " + token } }); d = await j(r);
  check("mark-paid again changes nothing", d.changed === false, d.message);
  r = await fetch(base + "/api/admin/orders.csv", { headers: { Authorization: "Bearer " + token } }); t = await r.text();
  check("CSV order log", r.status === 200 && t.includes(vNo), t.split("\n").length - 1 + " lines");
}
r = await order("stripe"); d = await j(r);
check("Stripe without key fails gracefully", r.status === 503 && d.error === "stripe_not_configured", d.message);
for (const p of ["/.dev.vars", "/.cj-api-key.txt", "/.admin-token.txt", "/wrangler.toml", "/.env.example", "/tools/export-orders.mjs", "/db/schema.sql"]) {
  r = await fetch(base + p); check("private " + p + " not served", r.status === 404, "status " + r.status);
}
for (const x of results) console.log((x.ok ? "PASS " : "FAIL ") + x.name + (x.info ? "  (" + x.info + ")" : ""));
console.log("TEST_ORDERS=" + created.join(","));
process.exit(results.every((x) => x.ok) ? 0 : 1);
