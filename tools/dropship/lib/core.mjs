/**
 * Pure helper functions for the dropship tools (no network, easy to test).
 */
import crypto from "node:crypto";

/** "9.50" -> 9.5, "3.20-7.80" or "3.2 -- 7.8" -> 3.2 (lowest), junk -> null */
export function parsePrice(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const nums = String(v).match(/\d+(?:\.\d+)?/g);
  return nums ? Math.min(...nums.map(Number)) : null;
}

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Suggested retail price.
 *  landed  = CJ product cost + shipping estimate
 *  price   = the larger of (landed x markup) and (landed + minProfit + payment fees), rounded up to .99
 *  fees    = Shopify Payments' US online rate, 2.9% + 30c (check your plan)
 */
export function suggestPrice(cost, shipping, { markup = 2, minProfit = 8, feePct = 0.029, feeFixed = 0.3 } = {}) {
  const landed = round2((cost || 0) + (shipping || 0));
  const floor = (landed + minProfit + feeFixed) / (1 - feePct);
  let price = Math.max(landed * markup, floor);
  price = Math.ceil(price) - 0.01;
  if (price < floor) price += 1;
  const fees = round2(price * feePct + feeFixed);
  return { landedCost: landed, suggestedPrice: round2(price), estFees: fees, estProfit: round2(price - landed - fees) };
}

/** Cheapest shipping option from a CJ freight quote. */
export function cheapestOption(options) {
  const list = (options || []).filter((o) => o && Number.isFinite(Number(o.logisticPrice)) && !o.error);
  if (!list.length) return null;
  list.sort((a, b) => Number(a.logisticPrice) - Number(b.logisticPrice));
  const o = list[0];
  return { method: o.logisticName, price: round2(Number(o.totalPostageFee || o.logisticPrice)), days: o.logisticAging || null };
}

function stockIn(variant, country) {
  return (variant.inventories || []).filter((i) => i.countryCode === country).reduce((s, i) => s + (Number(i.totalInventory) || 0), 0);
}

/** Turn a CJ product (list row + optional detail + optional freight quote) into a review candidate. */
export function buildCandidate({ row, detail, freight, keyword, pricing, now = new Date() }) {
  const variants = ((detail && detail.variants) || []).map((v) => ({
    vid: v.vid, sku: v.variantSku, name: v.variantNameEn || v.variantKey || "", cost: parsePrice(v.variantSellPrice),
    usStock: stockIn(v, "US"), cnStock: stockIn(v, "CN"),
  }));
  const costs = variants.map((v) => v.cost).filter((c) => c != null);
  const cost = costs.length ? Math.min(...costs) : parsePrice(row.nowPrice || row.discountPrice || row.sellPrice);
  const usStock = variants.reduce((s, v) => s + v.usStock, 0);
  const ship = cheapestOption(freight);
  const price = cost != null && ship ? suggestPrice(cost, ship.price, pricing) : null;
  const pid = row.id || row.pid || (detail && detail.pid);
  return {
    pid,
    productSku: row.sku || row.spu || (detail && detail.productSku) || null,
    title: row.nameEn || (detail && detail.productNameEn) || "",
    image: row.bigImage || (detail && detail.bigImage) || null,
    cjCategory: row.threeCategoryName || (detail && detail.categoryName) || null,
    keyword: keyword || null,
    cost,
    shipFrom: usStock > 0 ? "US" : "CN",
    usStock,
    shipping: ship,
    landedCost: price ? price.landedCost : null,
    suggestedPrice: price ? price.suggestedPrice : null,
    estProfit: price ? price.estProfit : null,
    cjSuggestedPrice: (detail && detail.suggestSellPrice) || null,
    variants,
    cjUrl: pid ? "https://cjdropshipping.com/product/-p-" + pid + ".html" : null,
    foundAt: now.toISOString(),
    approved: false,
  };
}

const CSV_COLS = ["approved", "pid", "title", "cost", "shipping", "shipDays", "shipFrom", "usStock", "landedCost", "suggestedPrice", "estProfit", "cjSuggestedPrice", "variants", "cjCategory", "keyword", "cjUrl", "image"];

function csvCell(v) {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function candidatesToCsv(cands) {
  const rows = cands.map((c) => ({
    approved: c.approved ? "yes" : "", pid: c.pid, title: c.title, cost: c.cost,
    shipping: c.shipping && c.shipping.price, shipDays: c.shipping && c.shipping.days, shipFrom: c.shipFrom, usStock: c.usStock,
    landedCost: c.landedCost, suggestedPrice: c.suggestedPrice, estProfit: c.estProfit, cjSuggestedPrice: c.cjSuggestedPrice,
    variants: c.variants.length, cjCategory: c.cjCategory, keyword: c.keyword, cjUrl: c.cjUrl, image: c.image,
  }));
  return [CSV_COLS.join(","), ...rows.map((r) => CSV_COLS.map((k) => csvCell(r[k])).join(","))].join("\r\n") + "\r\n";
}

/** Minimal CSV reader (handles quotes) for reading back the "approved" column. */
export function parseCsv(text) {
  const rows = []; let row = []; let cell = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.length > 1 || r[0]);
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

/** Public "coming soon" entry: no cost, no supplier ids, never buyable. */
export function toPendingPublic(item) {
  const id = "pending-" + crypto.createHash("sha1").update(String(item.pid)).digest("hex").slice(0, 10);
  return { id, title: item.title, category: item.category || null, image: item.image || null,
    plannedPrice: item.plannedPrice ?? item.suggestedPrice ?? null, status: "pending_shopify_listing" };
}

const cut = (s, n) => (s == null ? "" : String(s).trim().slice(0, n));

/**
 * Build a CJ "Create Order V2" payload from a Shopify order (shape of PAID_ORDERS_QUERY).
 * skuMap: { [shopifyVariantId]: { sku?, vid? } } overrides; otherwise the Shopify variant SKU is used
 * (the CJ app sets SKUs like "CJFT282672801AZ").
 * Returns { payload, cjLines, otherLines, problems }.
 */
export function buildCjOrderPayload(order, { skuMap = {}, logisticName = "", fromCountryCode = "US", orderPrefix = "BNG-" } = {}) {
  const problems = [];
  const cjLines = []; const otherLines = [];
  for (const li of (order.lineItems && order.lineItems.nodes) || []) {
    const qty = li.currentQuantity ?? li.quantity;
    if (!qty || li.requiresShipping === false) continue;
    const vId = li.variant && (li.variant.legacyResourceId || li.variant.id);
    const override = (vId && skuMap[String(vId)]) || null;
    const sku = (override && override.sku) || (li.variant && li.variant.sku) || li.sku || "";
    const line = { title: li.name || li.title, quantity: qty, shopifyVariantId: vId || null, sku };
    if ((override && (override.vid || override.sku)) || /^CJ[A-Z0-9]/i.test(sku)) {
      const p = { quantity: qty, storeLineItemId: String(li.id || "").split("/").pop() };
      if (override && override.vid) p.vid = override.vid;
      if (sku) p.sku = sku;
      cjLines.push({ ...line, cj: p });
    } else otherLines.push(line);
  }
  if (!cjLines.length) problems.push("No CJ items in this order (nothing to forward).");
  if (otherLines.length) problems.push(otherLines.length + " item(s) are not CJ products and must be fulfilled another way.");
  const a = order.shippingAddress || {};
  const name = a.name || [a.firstName, a.lastName].filter(Boolean).join(" ");
  const payload = {
    orderNumber: cut(orderPrefix + String(order.name || "").replace(/^#/, ""), 50),
    shippingCountryCode: cut(a.countryCodeV2, 20),
    shippingCountry: cut(a.country, 50),
    shippingProvince: cut(a.province, 50),
    shippingCity: cut(a.city, 50),
    shippingZip: cut(a.zip, 20),
    shippingCustomerName: cut(name, 50),
    shippingAddress: cut(a.address1, 500),
    shippingAddress2: cut(a.address2, 500),
    shippingPhone: cut(a.phone || order.phone, 20),
    remark: cut("Barks & Goods Shopify order " + order.name, 500),
    logisticName: cut(logisticName, 50),
    fromCountryCode: cut(fromCountryCode, 20),
    payType: 3, // create only: nothing is paid automatically; you review and pay in CJ
    products: cjLines.map((l) => l.cj),
  };
  for (const k of ["shippingCountryCode", "shippingCountry", "shippingProvince", "shippingCity", "shippingCustomerName", "shippingAddress"]) {
    if (!payload[k]) problems.push("Missing " + k + " (check the order's shipping address in Shopify).");
  }
  if (!payload.logisticName) problems.push("No shipping method chosen. Set CJ_API_KEY so a quote can pick one, or pass --logistic \"<CJ method name>\".");
  return { payload, cjLines, otherLines, problems };
}

/** Hide personal details when printing to the screen. */
export function redactPayload(p) {
  return { ...p, shippingCustomerName: p.shippingCustomerName ? p.shippingCustomerName[0] + "***" : "", shippingAddress: p.shippingAddress ? "***" : "",
    shippingAddress2: p.shippingAddress2 ? "***" : "", shippingPhone: p.shippingPhone ? "***" + p.shippingPhone.slice(-2) : "" };
}
