-- Barks & Goods custom checkout: order database (Cloudflare D1, which is SQLite).
-- Apply locally:  npx wrangler d1 execute barksandgoods-orders --local  --file db/schema.sql
-- Apply live:     npx wrangler d1 execute barksandgoods-orders --remote --file db/schema.sql
-- Safe to run more than once (IF NOT EXISTS everywhere).
-- Order numbers look like BG-10001: they are "BG-" + (10000 + id).

CREATE TABLE IF NOT EXISTS orders (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  order_number          TEXT UNIQUE,
  access_token          TEXT NOT NULL,              -- random secret in the customer's thank-you link
  status                TEXT NOT NULL,              -- pending_payment | awaiting_payment | paid | sent_to_supplier | shipped | delivered | cancelled
  payment_method        TEXT NOT NULL,              -- stripe | venmo | cashapp | paypal | bank
  currency              TEXT NOT NULL DEFAULT 'USD',
  subtotal_cents        INTEGER NOT NULL,
  shipping_cents        INTEGER NOT NULL,
  total_cents           INTEGER NOT NULL,
  shipping_method       TEXT NOT NULL,              -- standard | express
  email                 TEXT NOT NULL,
  customer_name         TEXT NOT NULL,
  phone                 TEXT,
  address1              TEXT NOT NULL,
  address2              TEXT,
  city                  TEXT NOT NULL,
  state                 TEXT NOT NULL,
  zip                   TEXT NOT NULL,
  country               TEXT NOT NULL DEFAULT 'US',
  note                  TEXT,
  stripe_session_id     TEXT,
  stripe_payment_intent TEXT,
  paid_at               TEXT,
  paid_via              TEXT,                       -- stripe_webhook | admin
  cj_status             TEXT NOT NULL DEFAULT 'none', -- none | sending | created | failed | dry_run
  cj_order_id           TEXT,
  cj_attempts           INTEGER NOT NULL DEFAULT 0,
  cj_updated_at         TEXT,
  cj_last_error         TEXT,
  tracking_number       TEXT,
  tracking_carrier      TEXT,
  tracking_url          TEXT,
  shipped_at            TEXT,
  delivered_at          TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_email ON orders(email);
CREATE INDEX IF NOT EXISTS idx_orders_stripe ON orders(stripe_session_id);

CREATE TABLE IF NOT EXISTS order_items (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id         INTEGER NOT NULL REFERENCES orders(id),
  variant_id       TEXT NOT NULL,
  product_id       TEXT,
  handle           TEXT,
  title            TEXT NOT NULL,
  variant_title    TEXT,
  unit_price_cents INTEGER NOT NULL,
  quantity         INTEGER NOT NULL,
  line_total_cents INTEGER NOT NULL,
  cj_vid           TEXT,
  cj_sku           TEXT
);
CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);

-- Every important thing that happens to an order (the permanent order log).
CREATE TABLE IF NOT EXISTS order_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id   INTEGER NOT NULL REFERENCES orders(id),
  type       TEXT NOT NULL,
  message    TEXT,
  detail     TEXT,           -- JSON
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_order ON order_events(order_id);

-- One row per (order, alert type), so an alert is never sent twice.
CREATE TABLE IF NOT EXISTS order_alerts (
  order_id   INTEGER NOT NULL,
  alert_type TEXT NOT NULL,  -- new_order | payment_confirmed | cj_failed
  created_at TEXT NOT NULL,
  PRIMARY KEY (order_id, alert_type)
);

-- Small key/value store (for example the cached CJ access token).
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT,
  updated_at TEXT NOT NULL
);
