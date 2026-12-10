/**
 * Payment methods for the custom checkout.
 *
 *   stripe   Card payments on Stripe's secure page (confirmed automatically by the Stripe webhook).
 *   venmo    \
 *   cashapp   > "Manual link" methods: the customer pays with a link or QR code and puts the order
 *   paypal   /  number in the note. Patrick checks the money arrived, then clicks "Mark paid" in admin.
 *   bank     Bank transfer: written instructions (account name, bank, routing, account number).
 *
 * TURN METHODS ON OR OFF: set PAYMENT_METHODS (Cloudflare variable or .dev.vars) to a comma list, e.g.
 *   PAYMENT_METHODS=stripe,venmo,bank
 * Leave it unset to offer all five. The order of the list is the order on the checkout page.
 *
 * YOUR HANDLES: set VENMO_USERNAME, CASHAPP_CASHTAG and PAYPAL_ME_HANDLE (see .dev.vars.example).
 * Until you do, the placeholders below are used.
 */
import { centsToDollars } from "./http.js";

export const MANUAL_LINK_METHODS = {
  venmo: {
    label: "Venmo",
    blurb: "Pay from the Venmo app. Your order number fills in the note for you.",
    envVar: "VENMO_USERNAME",
    placeholder: "YOUR-VENMO-HANDLE",
    prefillsNote: true,
    buildUrl: (handle, amount, note) =>
      "https://venmo.com/" + encodeURIComponent(handle) + "?txn=pay&amount=" + encodeURIComponent(amount) + "&note=" + encodeURIComponent(note),
    profileUrl: (handle) => "https://venmo.com/u/" + encodeURIComponent(handle),
  },
  cashapp: {
    label: "Cash App",
    blurb: "Pay from Cash App. Paste your order number in the note.",
    envVar: "CASHAPP_CASHTAG",
    placeholder: "YOUR-CASHTAG",
    prefillsNote: false, // Cash App does not reliably fill in a note from a link
    buildUrl: (handle, amount, note) =>
      "https://cash.app/$" + encodeURIComponent(handle) + "/" + encodeURIComponent(amount) + "?note=" + encodeURIComponent(note),
    profileUrl: (handle) => "https://cash.app/$" + encodeURIComponent(handle),
  },
  paypal: {
    label: "PayPal",
    blurb: "Pay with PayPal. Paste your order number in the note.",
    envVar: "PAYPAL_ME_HANDLE",
    placeholder: "YOUR-PAYPAL-HANDLE",
    prefillsNote: false, // PayPal.me does not reliably fill in a note from a link
    buildUrl: (handle, amount, note) =>
      "https://www.paypal.me/" + encodeURIComponent(handle) + "/" + encodeURIComponent(amount) + "USD?note=" + encodeURIComponent(note),
    profileUrl: (handle) => "https://www.paypal.me/" + encodeURIComponent(handle),
  },
};

export const ALL_METHODS = {
  stripe: { kind: "stripe", label: "Card", blurb: "Visa, Mastercard, Amex or Discover on Stripe's secure payment page." },
  venmo: { kind: "link", label: MANUAL_LINK_METHODS.venmo.label, blurb: MANUAL_LINK_METHODS.venmo.blurb },
  cashapp: { kind: "link", label: MANUAL_LINK_METHODS.cashapp.label, blurb: MANUAL_LINK_METHODS.cashapp.blurb },
  paypal: { kind: "link", label: MANUAL_LINK_METHODS.paypal.label, blurb: MANUAL_LINK_METHODS.paypal.blurb },
  bank: { kind: "bank", label: "Bank transfer", blurb: "Send a transfer from your bank. We show our bank details after you place the order." },
};
export const DEFAULT_METHOD_ORDER = ["stripe", "venmo", "cashapp", "paypal", "bank"];

export function enabledMethods(env = {}) {
  const raw = String(env.PAYMENT_METHODS || "").trim();
  const list = raw ? raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) : DEFAULT_METHOD_ORDER;
  return [...new Set(list)].filter((m) => ALL_METHODS[m]);
}

export const isManualLink = (m) => Object.prototype.hasOwnProperty.call(MANUAL_LINK_METHODS, m);

/** Clean a handle: drop a leading @ or $, allow letters, numbers, _ . - only. */
export function cleanHandle(raw) {
  const s = String(raw ?? "").trim().replace(/^[@$]+/, "");
  return /^[A-Za-z0-9_.-]{1,40}$/.test(s) ? s : "";
}

export function handleFor(method, env = {}) {
  const def = MANUAL_LINK_METHODS[method];
  return cleanHandle(env[def.envVar]) || def.placeholder;
}

export const paymentNote = (orderNumber) => "Order " + orderNumber;

/** Build the pay link for a manual-link method. amountCents is an integer. */
export function buildPayLink(method, handle, amountCents, orderNumber) {
  const def = MANUAL_LINK_METHODS[method];
  if (!def) throw new Error("Not a link payment method: " + method);
  const h = cleanHandle(handle) || def.placeholder;
  return def.buildUrl(h, centsToDollars(amountCents), paymentNote(orderNumber));
}

/** What the customer needs to pay, for a real order. Bank details only ever leave the server here. */
export function paymentInstructions(order, env = {}) {
  const m = order.payment_method;
  const amount = centsToDollars(order.total_cents);
  if (isManualLink(m)) {
    const def = MANUAL_LINK_METHODS[m];
    const handle = handleFor(m, env);
    return {
      method: m, kind: "link", label: def.label, amount, reference: order.order_number,
      url: buildPayLink(m, handle, order.total_cents, order.order_number),
      profileUrl: def.profileUrl(handle),
      handle: (m === "cashapp" ? "$" : "@") + handle,
      note: paymentNote(order.order_number),
      prefillsNote: def.prefillsNote,
      configured: handle !== def.placeholder,
    };
  }
  if (m === "bank") {
    const v = (k, ph) => String(env[k] || "").trim() || ph;
    return {
      method: "bank", kind: "bank", label: "Bank transfer", amount, reference: order.order_number,
      accountName: v("BANK_ACCOUNT_NAME", "YOUR ACCOUNT NAME"),
      bankName: v("BANK_NAME", "YOUR BANK NAME"),
      routingNumber: v("BANK_ROUTING_NUMBER", "000000000"),
      accountNumber: v("BANK_ACCOUNT_NUMBER", "0000000000"),
      accountType: String(env.BANK_ACCOUNT_TYPE || "").trim(),   // left out of the instructions when not set
      configured: !!(env.BANK_ACCOUNT_NAME && env.BANK_ROUTING_NUMBER && env.BANK_ACCOUNT_NUMBER),
    };
  }
  return { method: "stripe", kind: "stripe", label: "Card", amount, reference: order.order_number };
}
