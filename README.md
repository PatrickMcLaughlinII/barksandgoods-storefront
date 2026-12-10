# Barks & Goods — Custom Storefront

A fast, good-looking storefront for **[barksandgoods.com](https://barksandgoods.com)** that sells through your real Shopify store.
It's plain HTML, CSS and JavaScript, so there's nothing to install and no build step.

- **124 real products and 614 real variants** from your Shopify store (real photos, prices, sizes and colors).
- **Checkout really works:** shoppers land on your own Shopify checkout with their exact items, sizes and quantities.
- **Optional upgrade:** paste one token to get live prices, live stock and Shopify-managed carts.
- **Ready for marketing pixels:** Google Analytics 4, Meta Pixel, TikTok Pixel and Klaviyo are picked up automatically.

---

## 1. Preview it on your PC (2 ways)

**Option A, easiest:** double-click **`index.html`**. It opens in your browser, and everything works, including the cart and checkout.

**Option B, closest to a real website:** double-click **`start-preview.bat`**.
- It starts a small local web server and opens `http://localhost:8080/index.html` in your browser.
- It uses Python if you have it, or Node.js if you have that instead. If you have neither, it just opens `index.html`.
- Close the black window to stop it.

> To test checkout, add something to the cart and click **Checkout Securely on Shopify**. You'll land on your real
> Shopify checkout. Just don't pay, and nothing is ordered.

---

## 2. What's in the folder

```
Webpage-barksandgoods/
├── index.html              The page itself
├── start-preview.bat       Double-click to preview on Windows
├── README.md               This guide
├── css/
│   ├── styles.css          All the styling (colors, fonts, layout)
│   └── extras.css          Styling for the store extras
├── js/
│   ├── shopify-config.js   ⭐ YOUR SETTINGS: token, free-shipping amount, featured products
│   ├── products-data.js    Your real catalog snapshot (auto-generated, don't hand-edit)
│   ├── shopify-hooks.js    Cart, checkout and Shopify API engine
│   ├── custom-hooks.js     Optional place for your own tracking code
│   ├── storefront-extras.js Shipping bar, reviews, signup popup, Message-us button, GA4
│   └── app.js              Draws the page and wires up every button
├── data/
│   └── reviews.json        Your product reviews (starts empty)
├── assets/
│   └── favicon.svg         Browser-tab icon
└── tools/
    ├── build_catalog.py    Rebuilds products-data.js from your live store
    └── refresh-catalog.bat Double-click to run it on Windows
```

---

## 3. How selling works

### Mode 1: works right now (no setup)
- The cart is saved in the shopper's browser under the name `barksandgoods_cart_v1`, so it survives page refreshes.
- **Checkout** builds a Shopify *cart permalink* like:
  `https://hgbdzb-sn.myshopify.com/cart/72020577911037:2,72058683556093:1?ref=custom_storefront&note=...`
  Shopify turns that into a fresh cart with those exact variants and quantities and opens your checkout.
  The cart's **order note** goes along, and it shows up on the order in Shopify admin.
- **Buy Now** (in Quick View) does the same for a single item.
- Orders arrive in Shopify admin as normal. The `ref=custom_storefront` tag appears in the order's
  *Conversion summary*, so you can see which orders came from this page.

### Mode 2: Storefront API (optional, about 5 minutes)
This gives you live prices and stock, and real Shopify carts (`cartCreate`, `cartLinesAdd`, `cartLinesUpdate`,
`cartLinesRemove`, `cartNoteUpdate`).

1. In Shopify admin, go to **Settings → Apps and sales channels → Develop apps**
   (or install Shopify's free **Headless** sales channel).
2. Create an app. Under **Storefront API access**, turn on at least:
   `unauthenticated_read_product_listings`, `unauthenticated_read_product_inventory`,
   `unauthenticated_write_checkouts`, `unauthenticated_read_checkouts`.
3. Install the app and copy the **Storefront API access token**. This is the *public* one, and it's safe in a
   browser. **Never** paste an Admin API token (it starts with `shpat_`).
4. Open `js/shopify-config.js` and paste it in:
   ```js
   storefrontAccessToken: "paste-your-public-token-here",
   ```
5. Save the file and refresh the page. If the API is ever unreachable, checkout falls back to Mode 1 automatically,
   so you never lose a sale.

> Make sure the products are available to the sales channel that owns the token (in the product page's
> **Publishing** section), or the API won't return them.

---

## 4. Marketing pixels and analytics

Paste the official snippet into the `<head>` of `index.html`. Standard ecommerce events are then sent **automatically**:

| Storefront event   | Google Analytics 4 | Meta Pixel        | TikTok Pixel        | Klaviyo          |
|--------------------|--------------------|-------------------|---------------------|------------------|
| Product opened     | `view_item`        | `ViewContent`     | `ViewContent`       | Viewed Product   |
| Add to cart        | `add_to_cart`      | `AddToCart`       | `AddToCart`         | Added to Cart    |
| Remove from cart   | `remove_from_cart` | n/a               | n/a                 | n/a              |
| Checkout clicked   | `begin_checkout`   | `InitiateCheckout`| `InitiateCheckout`  | Started Checkout |
| Search             | `search`           | `Search`          | `Search`            | n/a              |
| Newsletter signup  | `sign_up`          | `Lead`            | `CompleteRegistration` | n/a           |

For anything custom, use `js/custom-hooks.js`:

```js
BarksAndGoodsHooks.onAddToCart((e) => { /* e.items, e.value, e.currency */ });
BarksAndGoodsHooks.onRemoveFromCart((e) => {});
BarksAndGoodsHooks.onCheckoutStart((e) => {});   // e.mode = "permalink" or "storefront-api"
BarksAndGoodsHooks.onProductView((e) => {});
BarksAndGoodsHooks.onSearch((e) => {});          // e.query, e.resultCount
BarksAndGoodsHooks.onNewsletterSignup((e) => {});
BarksAndGoodsHooks.onCartUpdated((cart) => {});
BarksAndGoodsHooks.onError((e) => {});
```
Every event also fires as a browser event (`barksandgoods:add_to_cart`, and so on) for Google Tag Manager.

---

## 5. Common edits (all in `js/shopify-config.js`)

| Change                                  | Setting                  |
|-----------------------------------------|--------------------------|
| Free-shipping bar amount (now $70)      | `freeShippingThreshold`  |
| The 3 hero products                     | `heroHandles`            |
| Products pinned to the top              | `featuredHandles`        |
| The spotlight product                   | `spotlightHandle`        |
| Hide a product from this page           | `hiddenHandles`          |
| Products per "Load more"                | `pageSize`               |
| See hook events in the browser console  | `debug: true`            |

A product's *handle* is the last part of its URL: `barksandgoods.com/products/`**`rope-leash-natural`**.

---

## 5b. Store extras (built into this site, no apps needed)

Shopify theme apps (chat bubbles, shipping bars, review widgets, signup popups) can't run on a site that isn't
hosted by Shopify, so these are built right into the page in `js/storefront-extras.js` and `css/extras.css`.
All of their settings are in `js/shopify-config.js`.

| Feature | What it does | Where its data comes from | You need to |
|---|---|---|---|
| Free-shipping bar | A strip under the menu and a meter in the cart: "You're $X away from free U.S. standard shipping" | `freeShippingThreshold` (70), copied from your Shopify shipping rates (General profile, Domestic Standard free at $70+) | Change the number if you change the rate in Shopify |
| Reviews | "Customer reviews" in every Quick View, stars on product cards once a product has reviews | `data/reviews.json` (starts empty, so it says "Be the first to review"). "Write a review" opens an email to you | Paste real reviews into `data/reviews.json` (instructions are inside the file) |
| Signup popup | Shows once per visitor after 25 seconds, never again once closed or after they sign up | Sends the email to Shopify's own signup form, like the Pack Club form. Subscribers appear in Shopify admin > Customers with email marketing on | Nothing. Turn it off with `newsletterPopup.enabled: false` |
| "Questions? Message us" | Button in the bottom-right corner that opens quick answers (copied from the FAQ on this page), a message form and an email link | The form sends to your Shopify store's Contact form, which emails you. The email link uses `contact.email` | Nothing |
| Google Analytics 4 | Loads GA4 and sends shopping events | `googleAnalyticsId` | **Placeholder:** paste your ID ("G-...") to turn it on |

Tips:
- To see the popup again while testing, add `?popup` to the address (for example `http://localhost:8080/index.html?popup`).
- Reviews only load when the site runs from a web server (the live site or `start-preview.bat`). If you just
  double-click `index.html`, every product shows "Be the first to review".
- Shopify may show a quick "I'm not a robot" check in the new tab when someone signs up or sends a message.

---

## 6. Refresh the product catalog

When you add products or change prices in Shopify, update the snapshot:

- Double-click `tools\refresh-catalog.bat` (needs Python, free from python.org), **or**
- Run `python tools/build_catalog.py` in this folder.

If your store's bot protection blocks the download, open `https://hgbdzb-sn.myshopify.com/products.json?limit=250` in
your browser, save the page as `products.json` in this folder, then run:
`python tools/build_catalog.py --from-file products.json`

(With a Storefront API token, prices and stock refresh live anyway. Re-running the script is only needed for
*new* products.)

Products are grouped into categories automatically by their title, type and tags (see `CATEGORY_RULES` at the
top of `tools/build_catalog.py`). Three non-dog items are hidden from this page: the kids' toy organizer,
the twin floor bed and the mouse trap. They stay on Shopify.

---

## 7. Put it online (pick one)

- **Netlify (easiest):** go to <https://app.netlify.com/drop> and drag this whole folder onto the page. Done.
- **Cloudflare Pages:** Workers & Pages → Create → Pages → *Upload assets* → drag the folder.
- **Vercel:** `npx vercel` in this folder, or import the GitHub repo. No build command, output directory `.`.
- **GitHub Pages:** push the folder to a repo → Settings → Pages → *Deploy from branch* → `main` / root.

Your Shopify store keeps working exactly as it is. This page is an extra storefront that sends shoppers to the
same Shopify checkout. To use it on its own domain (for example `shop.barksandgoods.com`), add that domain in
your host's settings.

---

## 8. Troubleshooting

| Problem | Fix |
|---|---|
| Page is unstyled or has no products | Keep the `css/` and `js/` folders next to `index.html`. |
| Checkout says an item is unavailable | The product was changed in Shopify. Refresh the catalog (section 6). |
| Live prices aren't updating | Check the token in `shopify-config.js`, then press F12 → Console for the error message. |
| `start-preview.bat` closes instantly | Install Python from python.org (tick "Add to PATH"), or just open `index.html`. |

Built on Shopify Storefront API **2026-10**. All GraphQL in `js/shopify-hooks.js` has been validated against that
version's schema.

---

## 9. Jarvis and other AI assistants (read-only API)

The site publishes plain JSON files that any assistant can read, with no key:

- `/api/products.json`: every buyable product with price, sale price, stock, photo, product link and a ready cart link
- `/api/pending.json`: approved "coming soon" items (not buyable)
- `/api/index.json` and `/llms.txt`: where to start

Order status (`/api/order-status`) needs a private key, because it reads real orders. It runs as a Cloudflare Pages
Function (`functions/api/order-status.js`) and returns only payment, shipping and tracking status. Full guide with
examples: [api/README.md](api/README.md).

> For the order-status function to run on Cloudflare Pages, deploy by **connecting this GitHub repo** (Workers & Pages > Create > Pages > Connect to Git; framework preset None, build command empty, output directory `/`). Drag-and-drop uploads don't include Functions. Then add `JARVIS_API_KEY` and the Shopify credentials under Settings > Variables and Secrets.

**After every catalog refresh, run `node tools/build_api.mjs`** so the JSON files match (`refresh-catalog.bat` does it for you).

## 10. Dropshipping tools (CJ Dropshipping)

`tools/dropship/` has helpers to find CJ pet products with cost, shipping and a suggested price, to line up approved
ones as "pending Shopify listing", and a backup script that prepares CJ orders from paid Shopify orders (dry run by default).
Read [tools/dropship/README.md](tools/dropship/README.md).

**Secrets** (CJ API key, Shopify Admin token, Jarvis key) go in a `.env` file (copy `.env.example`) or in Cloudflare's
settings. `.env` is gitignored. Never put them in `js/`, because everything in `js/` is public.

**Tests:** `node --test "tests/*.test.mjs"`
