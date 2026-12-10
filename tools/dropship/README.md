# Dropshipping tools (CJ Dropshipping)

## How it fits together

```
Shopper on the custom site ──"Checkout"──▶ Shopify checkout (hgbdzb-sn.myshopify.com)
                                               │  order is paid and saved in Shopify
                                               ▼
                              CJ Dropshipping app (already connected to your store)
                                               │  pulls the order, you pay CJ, CJ ships
                                               ▼
                            CJ sends tracking ▶ Shopify marks it fulfilled ▶ customer email
```

- The custom site never takes payment. Every sale is a normal Shopify order.
- Fulfillment uses the **CJ Dropshipping app inside Shopify**. CJ shows your store (`hgbdzb-sn`, "BarksandGoods")
  as connected since Oct 12, 2026, so nothing new has to be installed. Keep products **connected** in the app
  (CJ: My CJ > Products > Connection), so their orders map to CJ variants automatically.
- The scripts below are helpers around that. They read CJ and Shopify and save files on your PC.
  They never change the Shopify store, and no order is paid automatically.

## Setup (once)

1. Install Node.js (already on your PC). No packages needed.
2. Copy `.env.example` to `.env` in the project folder and fill in what you have:
   - `CJ_API_KEY`: CJ website > My CJ > Authorization > API > API Key.
   - `SHOPIFY_ADMIN_TOKEN` (or `SHOPIFY_CLIENT_ID` + `SHOPIFY_CLIENT_SECRET`): needed only for `forward-orders.mjs`
     and the Jarvis order-status endpoint. Read-only scopes: `read_orders`, `read_products`.
3. Private files go in `tools/dropship/work/`, which is gitignored and never published.

## 1. Find products: `cj-products.mjs`

```bat
node tools\dropship\cj-products.mjs search "dog harness" "orthopedic dog bed" --details 10
```

For each match it gets the CJ cost of every variant, which warehouse has stock (US first), and a shipping quote to
Crockett, TX 75835 (change it with `--zip`). Then it works out a suggested price:

- landed cost = CJ cost + shipping
- suggested price = the larger of 2 × landed cost (`--markup`) or landed cost + $8 profit (`--min-profit`) + card fees (2.9% + 30¢), rounded to .99

Results: `tools/dropship/work/candidates.csv` (open in Excel) and `candidates.json`.

## 2. Approve: "pending Shopify listing"

Type `yes` in the **approved** column of the CSV, save, then:

```bat
node tools\dropship\cj-products.mjs approve --from-csv
:: or by id, with your own price:
node tools\dropship\cj-products.mjs approve 04A22450-67F0-4617-A132-E7AE7F8963B0 --price 34.99
```

Approved items go into:
- `work/approved.json` (private: cost, CJ ids, SKUs)
- `data/pending-listings.json` → `/api/pending.json` (public: title, photo, planned price, **no cost**)

They are **not** shown on the storefront and are **not buyable**. The storefront only sells what's in Shopify.

## 3. Make an approved item buyable (your go-ahead: this changes the live store)

1. In CJ, open the product and use **List / Push to Shopify** (the CJ app creates the product, connected to CJ, with CJ SKUs).
2. Check it: `node tools\dropship\cj-products.mjs check-shopify` (finds it in Shopify by SKU, marks it "listed").
3. Refresh the catalog: `python tools\build_catalog.py` then `node tools\build_api.mjs`. Commit and push.

## 4. Backup order forwarding: `forward-orders.mjs`

Use this only if a paid order did **not** show up in CJ by itself (for example, a product that isn't connected in the app).

```bat
node tools\dropship\forward-orders.mjs                 :: dry run: prepares payloads, sends nothing
node tools\dropship\forward-orders.mjs --order 1001     :: one order, still a dry run
node tools\dropship\forward-orders.mjs --order 1001 --submit
```

- It reads **paid, unfulfilled, open** Shopify orders, keeps CJ items (SKUs starting with `CJ`, or ones you map in
  `work/sku-map.json` as `{"<shopify variant id>": {"sku": "CJ...", "vid": "..."}}`), picks the warehouse and the cheapest
  CJ shipping method (read-only quote), and writes the CJ payload to `work/orders/BNG-1001.json`.
- **Dry run is the default.** `--submit` is required to create anything, and even then the order is created with
  `payType: 3` (create only), so **CJ charges nothing** until you pay it yourself in My CJ > Orders.
- Before creating, it checks for duplicates three ways: its own log (`work/forwarded.json`), Shopify tags containing
  "cj"/"forwarded", and whether CJ already has the order number.
- Never use `--submit` for an order the CJ app already pulled in, or it will ship twice.

## Files

| File | What it is |
|---|---|
| `cj-products.mjs` | Search, price, approve, check-shopify |
| `forward-orders.mjs` | Backup: Shopify paid orders → CJ order payloads |
| `lib/cj.mjs` | CJ Open API client (token cache, 1 request/second limit) |
| `lib/shopify-admin.mjs` | Read-only Shopify Admin GraphQL (refuses mutations) |
| `lib/core.mjs` | Pricing, CSV and payload logic (unit-tested) |
| `work/` | Private outputs (gitignored) |
