/** Input checks for the checkout form. US shipping only for now. */

export const US_STATES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR VI GU AS MP AA AE AP".split(" "));

const clean = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export function normalizeEmail(raw) {
  const s = String(raw ?? "").trim().toLowerCase();
  return s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
}

/** Returns { ok:true, value } or { ok:false, field, message }. */
export function validateCustomer(input) {
  const c = input || {};
  const email = normalizeEmail(c.email);
  if (!email) return { ok: false, field: "email", message: "Enter a valid email address." };
  const name = clean(c.name, 100);
  if (name.length < 2) return { ok: false, field: "name", message: "Enter the full name for shipping." };
  const phoneRaw = clean(c.phone, 30);
  const phone = phoneRaw ? phoneRaw.replace(/[^\d+]/g, "") : "";
  if (phoneRaw && (phone.replace(/\D/g, "").length < 10 || phone.length > 16)) return { ok: false, field: "phone", message: "Enter a valid phone number, or leave it blank." };
  const address1 = clean(c.address1, 200);
  if (address1.length < 3) return { ok: false, field: "address1", message: "Enter a street address." };
  const address2 = clean(c.address2, 200);
  const city = clean(c.city, 80);
  if (city.length < 2) return { ok: false, field: "city", message: "Enter a city." };
  const state = clean(c.state, 2).toUpperCase();
  if (!US_STATES.has(state)) return { ok: false, field: "state", message: "Pick a US state." };
  const zip = clean(c.zip, 10);
  if (!/^\d{5}(-\d{4})?$/.test(zip)) return { ok: false, field: "zip", message: "Enter a 5-digit ZIP code." };
  const country = clean(c.country || "US", 2).toUpperCase();
  if (country !== "US") return { ok: false, field: "country", message: "Sorry, we only ship within the United States right now." };
  return { ok: true, value: { email, name, phone, address1, address2, city, state, zip, country } };
}

export function cleanNote(v) { return clean(v, 500); }
