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
│   └── styles.css          All the styling (colors, fonts, layout)
├── js/
│   ├── shopify-config.js   ⭐ YOUR SETTINGS: token, free-shipping amount, featured products
│   ├── products-data.js    Your real catalog snapshot (auto-generated, don't hand-edit)
│   ├── shopify-hooks.js    Cart, checkout and Shopify API engine
│   ├── custom-hooks.js     Optional place for your own tracking code
│   └── app.js              Draws the page and wires up every button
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
