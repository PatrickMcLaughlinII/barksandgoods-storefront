# Barks & Goods API (for Jarvis and other assistants)

Everything here is **read-only**. The product files are plain JSON files published with the site, so they are fast,
free to host, and can be read from anywhere (CORS is open). Only order status needs a key, because it reads real orders.

Replace `SITE` below with the site's address: `https://barksandgoods.com` once the domain points at the custom
storefront, or the Cloudflare Pages address (`https://<project>.pages.dev`) until then.

| Endpoint | Method | Key | What it returns |
|---|---|---|---|
| `/api/index.json` | GET | none | List of endpoints (start here) |
| `/api/products.json` | GET | none | Every buyable product |
| `/api/pending.json` | GET | none | Approved "coming soon" items. **Not buyable** |
| `/api/order-status` | POST (or GET) | `Bearer JARVIS_API_KEY` | Payment, fulfillment and tracking status of one order |
| `/llms.txt` | GET | none | Short plain-text guide for AI assistants |

## Products: `GET /api/products.json`

```bash
curl -s SITE/api/products.json | jq '.count, .products[0]'
```

Top level: `generatedAt`, `currency`, `count`, `freeShippingThreshold`, `products[]`.

Each product:

| Field | Meaning |
|---|---|
| `id`, `handle` | Shopify product id and URL handle |
| `title`, `summary`, `category`, `categoryName` | What it is |
| `price` | Price of the first in-stock variant (USD). `priceMin` / `priceMax` cover all variants |
| `compareAtPrice` | "Was" price if it's on sale, else `null` |
| `available` | `true` if at least one variant is in stock |
| `shipsFromUS` | Ships from a US warehouse |
| `image` | Main photo URL |
| `productUrl` | Product page on Shopify |
| `cartUrl` | Opens a Shopify cart with 1 of the first in-stock variant, ready for checkout |
| `variants[]` | `id`, `title`, `options`, `price`, `compareAtPrice`, `available`, `cartUrl` |

**Cart links.** `https://hgbdzb-sn.myshopify.com/cart/VARIANT_ID:QTY`. Join several items with commas:
`/cart/72020577911037:2,72058683556093:1`. Links include `?ref=jarvis` so orders from Jarvis show up in Shopify.

Examples with `jq`:

```bash
# In-stock harnesses under $40
curl -s SITE/api/products.json | jq '.products[] | select(.available and .category=="walk" and .price<40) | {title, price, cartUrl}'
# Find by words in the title
curl -s SITE/api/products.json | jq '.products[] | select(.title|test("bed";"i")) | {title, price, productUrl}'
```

The snapshot updates whenever the catalog is refreshed. Prices at Shopify checkout are the final word.

## Coming soon: `GET /api/pending.json`

```bash
curl -s SITE/api/pending.json
```

Items Patrick approved from a supplier that are **not in Shopify yet**. Every item has `"buyable": false` and no cart link.
Don't offer them as available. Say "coming soon" at most.

## Order status: `POST /api/order-status`

Needs the key. The customer's order number and the email used at checkout must both match.

```bash
curl -s -X POST SITE/api/order-status \
  -H "Authorization: Bearer $JARVIS_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"orderNumber":"1001","email":"customer@example.com"}'
```

GET also works (`SITE/api/order-status?orderNumber=1001&email=customer%40example.com`), but POST keeps the email out of
server logs, so use POST.

Success (`200`):

```json
{
  "orderNumber": "#1001",
  "placedAt": "2026-12-01T16:00:00Z",
  "cancelled": false,
  "financialStatus": "PAID",
  "fulfillmentStatus": "FULFILLED",
  "shipments": [
    {
      "status": "IN_TRANSIT",
      "updatedAt": "2026-12-03T14:12:00Z",
      "estimatedDeliveryAt": null,
      "deliveredAt": null,
      "tracking": [{ "carrier": "USPS", "number": "9400...", "url": "https://tools.usps.com/..." }]
    }
  ]
}
```

It never returns the customer's name, address, phone, email or items.

| Status | Meaning |
|---|---|
| 200 | Found. Body as above |
| 400 | `orderNumber` or a valid `email` is missing |
| 401 | Missing or wrong key |
| 404 | No order with that number **and** email (same answer either way, on purpose) |
| 502 | Couldn't reach Shopify. Try again later |
| 503 | The server isn't set up yet (missing `JARVIS_API_KEY` or Shopify credentials) |

`financialStatus` values come from Shopify (e.g. `PAID`, `PENDING`, `REFUNDED`, `PARTIALLY_REFUNDED`).
`fulfillmentStatus` examples: `UNFULFILLED`, `IN_PROGRESS`, `PARTIALLY_FULFILLED`, `FULFILLED`.

## Where the code lives

- `tools/build_api.mjs` builds the JSON files from `js/products-data.js` (run `node tools/build_api.mjs` after a catalog refresh).
- `functions/api/order-status.js` is the order-status endpoint (Cloudflare Pages Function). Its secrets are set in Cloudflare, not in code.
- `server/render-server.mjs` runs the same site and endpoint on Render or any Node host.
- Tests: `node --test "tests/*.test.mjs"`
