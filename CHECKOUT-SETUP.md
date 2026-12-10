# Custom checkout setup (Card, Venmo, Cash App, PayPal, Bank transfer)

This guide is written for you, Grand Supreme Warlord. You don't need to know how to code. Do the steps in order. Each step says exactly where to click.

## What you have now

- **checkout.html**: the checkout page. The shopper fills in an address, picks the shipping speed, and picks one of five equal payment choices: **Card (Stripe)**, **Venmo**, **Cash App**, **PayPal** or **Bank transfer**.
- **thank-you.html**: shows the order number and how to pay. Venmo, Cash App and PayPal get a pay button, a QR code and a "Copy order number" button. Bank transfer shows your bank details with the order number as the reference.
- **order-status.html**: customers type in their order number (like BG-10001) and email to see the status and tracking.
- **admin.html**: your private orders page. It lists orders, has **Mark paid**, **Retry CJ**, **Sync tracking**, and **Download order log (CSV)**.
- **Alerts**: an email and/or a webhook message for every new order, every confirmed payment, and every failed CJ order.
- **CJ handoff**: a paid order is sent straight to CJ Dropshipping through CJ's API.

Switch back to the Shopify checkout any time: open `js/shopify-config.js` and change `checkoutMode: "custom"` to `checkoutMode: "shopify"`.

## How an order flows

| Payment | Order starts as | Becomes "Paid" when | Goes to CJ |
|---|---|---|---|
| Card (Stripe) | Waiting for card payment | Stripe tells the site (automatic) | Automatically, right after payment |
| Venmo / Cash App / PayPal | Awaiting payment | You click **Mark paid** in admin | Right after you click Mark paid |
| Bank transfer | Awaiting payment | You click **Mark paid** in admin | Right after you click Mark paid |

**Important note about Cash App and PayPal:** their links can't reliably fill in the payment note. The thank-you page shows the order number in big text with a **Copy order number** button and the words "Paste this in the payment note". Venmo's link does fill in the note, but customers should still check it.

---

## Where every setting goes

All settings are "name = value" pairs. You put the **same names** in two places:

- **On your PC for testing:** a file called `.dev.vars` in the project folder. Make it by copying `.dev.vars.example` and renaming the copy. It's already in .gitignore, so it never goes to GitHub.
- **On the live site:** Cloudflare dashboard → **Workers & Pages** → **barksandgoods** → **Settings** → **Variables and Secrets** → **Add**. Choose **Secret** (Encrypt) for anything private. You can also do it from the PC: `npx wrangler pages secret put NAME --project-name barksandgoods`. It asks for the value and doesn't show it on screen.

| Setting | What it is | Private? |
|---|---|---|
| ADMIN_TOKEN | Password for admin.html (40+ random characters) | Yes |
| STRIPE_SECRET_KEY | Stripe secret key (sk_test_... then sk_live_...) | Yes |
| STRIPE_WEBHOOK_SECRET | Stripe webhook signing secret (whsec_...) | Yes |
| VENMO_USERNAME | Your Venmo handle with no @ (placeholder YOUR-VENMO-HANDLE) | No |
| CASHAPP_CASHTAG | Your $cashtag with no $ (placeholder YOUR-CASHTAG) | No |
| PAYPAL_ME_HANDLE | The name in your paypal.me link (placeholder YOUR-PAYPAL-HANDLE) | No |
| BANK_ACCOUNT_NAME, BANK_NAME, BANK_ROUTING_NUMBER, BANK_ACCOUNT_NUMBER, BANK_ACCOUNT_TYPE | Bank transfer details | Yes |
| PAYMENT_METHODS | Which choices to show, e.g. `stripe,venmo,bank` (default: all five) | No |
| CJ_API_KEY | CJ Dropshipping API key | Yes |
| CJ_DRY_RUN | `true` = never send to CJ, only log it | No |
| CJ_AUTO_PAY | `true` = pay CJ from your CJ balance automatically (default `false`) | No |
| SEND_UNPAID_TO_CJ | `true` = send unpaid Venmo/Cash App/PayPal/bank orders to CJ right away (default `false`) | No |
| CJ_LOGISTIC_NAME, CJ_FROM_COUNTRY | Optional fixed CJ shipping method, and warehouse country (default US) | No |
| RESEND_API_KEY | Resend key for alert emails | Yes |
| ALERT_EMAIL_TO | Where alerts go (default pmclaughlin729@gmail.com) | No |
| ALERT_EMAIL_FROM | Sender (default `Barks and Goods <onboarding@resend.dev>`) | No |
| ALERT_WEBHOOK_URL, ALERT_WEBHOOK_SECRET | Optional webhook for alerts | URL: no, secret: yes |
| SITE_URL | The site's address, e.g. https://barksandgoods.pages.dev | No |

The plain settings CJ_DRY_RUN, CJ_AUTO_PAY, SEND_UNPAID_TO_CJ and ALERT_EMAIL_TO are kept in `wrangler.toml` under `[vars]`. When a deploy uses wrangler.toml, Cloudflare uses those values, so change them in that file.

---

## Step 1: Stripe (card payments)

1. Go to **stripe.com** and click **Start now**. Sign up with your email.
2. Stay in **Test mode** (the toggle at the top). Test mode uses fake cards, so no real money moves.
3. Click **Developers** → **API keys**. Copy the **Secret key** (starts with `sk_test_`). Put it in `STRIPE_SECRET_KEY`.
4. Set up the webhook. This is how Stripe tells the site "this order is paid":
   - Click **Developers** → **Webhooks** → **Add endpoint**.
   - Endpoint URL: `https://barksandgoods.pages.dev/api/stripe-webhook`
   - Events: pick **checkout.session.completed**, **checkout.session.async_payment_succeeded** and **checkout.session.expired**.
   - Save, then click **Reveal** under **Signing secret** (starts with `whsec_`). Put it in `STRIPE_WEBHOOK_SECRET`.
5. Test it: place an order with Card and pay with the test card **4242 4242 4242 4242**, any future date, and any 3 digits.
6. **Going live later:** finish Stripe's business verification (it asks for your SSN or EIN and the bank account for payouts). Then switch off Test mode and repeat steps 3 and 4 with the live keys (`sk_live_...`, plus a new live webhook secret).

Only cards are turned on in Stripe; Apple Pay and Google Pay show up automatically. Bank transfer is NOT done through Stripe. It's the separate written-instructions option.

## Step 2: Venmo

1. Venmo's rules say selling goods needs a **Venmo business profile**. In the Venmo app, tap **Me** → your name at the top → **Create a business profile**.
2. Your handle is the name after the @ (for example `@BarksAndGoods`). Put it in `VENMO_USERNAME` **without** the @.
3. The customer's button opens `https://venmo.com/YOUR-HANDLE?txn=pay&amount=TOTAL&note=Order BG-10001`. The backup link is `https://venmo.com/u/YOUR-HANDLE`.
4. Optional: if you'd rather show Venmo's own QR code image, save it as `assets/venmo-qr.png`. The page uses its own generated QR code first, and your image only if that can't be made.

## Step 3: Cash App

1. In Cash App, tap your profile picture. Your **$Cashtag** is shown there.
2. Put it in `CASHAPP_CASHTAG` **without** the $.
3. The pay link looks like `https://cash.app/$YOUR-CASHTAG/42.50`. Cash App doesn't reliably fill in the note, so customers paste the order number themselves.

## Step 4: PayPal

1. Log in at paypal.com, then go to **paypal.me** and create your PayPal.Me link (use a business account for selling).
2. Your handle is the part after `paypal.me/`. Put it in `PAYPAL_ME_HANDLE`.
3. The pay link looks like `https://www.paypal.me/YOUR-HANDLE/42.50USD`. PayPal.Me doesn't reliably fill in the note either.

## Step 5: Bank transfer

Put your details in `BANK_ACCOUNT_NAME`, `BANK_NAME`, `BANK_ROUTING_NUMBER`, `BANK_ACCOUNT_NUMBER` and `BANK_ACCOUNT_TYPE` (Checking or Savings). Mark them as **Secret** in Cloudflare.

They're never in a public file. They only appear on the thank-you page of someone who actually placed a bank-transfer order. Still, anyone who places an order will see them, so consider a separate business checking account just for this.

## Step 6: CJ Dropshipping

1. CJ dashboard → **Authorization** (or **My CJ** → **API**) → **Generate API key**. Put it in `CJ_API_KEY`.
2. **Map your products.** CJ needs its own variant ID or SKU for every item. **Already done for 481 of your 614 variants:** their CJ SKUs were copied (read-only) from your Shopify variants, where the CJ app put them. The other 133 (SKUs like BWV-..., for example the made-in-USA treats) aren't CJ products. If an order has some of those, the CJ items still go to CJ and you get an alert to ship the rest yourself. Open `data/cj-variant-map.json`. Each site variant has a row; fill in `"vid"` (CJ variant ID) or `"sku"` (CJ variant SKU, starts with CJ).
   - Where to find them: the CJ product page → Variants, or in Shopify admin → Products → the product → the variant's SKU field. The CJ app puts the CJ SKU there. Only read it; don't change anything in Shopify.
   - Shortcut commands (in the project folder):
     `node tools/cj-variant-map.mjs missing` lists what's missing.
     `node tools/cj-variant-map.mjs sku 72132965138685 CJXXXXXXX` fills one in.
     `node tools/cj-variant-map.mjs` shows how many are done.
   - After editing the file by hand, run `node tools/build_server_catalog.mjs`.
3. **Safety switches:**
   - `CJ_DRY_RUN=true`: nothing goes to CJ. The would-be order is written to the order history so you can check it.
   - `CJ_AUTO_PAY=false` (recommended): CJ orders are created but wait for you to pay them in the CJ dashboard (My CJ → Orders → Awaiting payment).
   - `SEND_UNPAID_TO_CJ=false` (recommended): Venmo, Cash App, PayPal and bank orders go to CJ only after you click Mark paid. **If you set it to true,** CJ gets the order before you know you were paid. If the customer never pays, you could ship (and pay CJ for) an order nobody paid for.
4. If NO item in an order has a CJ ID, that order is **not** sent. You get a "CJ order failed" alert, and the order shows the problem in admin. Fix the mapping, then click **Retry CJ**. Retrying never creates a second CJ order: the site first asks CJ whether that order number already exists.
5. **Tracking:** click **Sync tracking** in admin. Later, a scheduled job can call `POST /api/sync-tracking` with the admin token every few hours (for example a free cron service or a small Cloudflare Worker with a Cron Trigger).

## Step 7: Order alerts (email and webhook)

**Email through Resend (free, 3,000 emails a month):**
1. Go to **resend.com**, click **Get started**, and sign up with **pmclaughlin729@gmail.com**. Click the link in the confirmation email.
2. Click **API Keys** → **Create API Key** (Permission: Sending access). Copy it. It's shown once. Put it in `RESEND_API_KEY` as a Secret.
3. Leave `ALERT_EMAIL_FROM` as `Barks and Goods <onboarding@resend.dev>`. **Resend's test sender can only send to the email address that owns the Resend account**, which is why you sign up with pmclaughlin729@gmail.com. Once barksandgoods.com is on Cloudflare (after Jan 31, 2027), add the domain in Resend (Domains → Add) and switch to something like `orders@barksandgoods.com`.

**Webhook (optional):** set `ALERT_WEBHOOK_URL`. The site sends a POST with this JSON:

```json
{
  "event": "order.new | order.payment_confirmed | order.cj_failed",
  "type": "new_order | payment_confirmed | cj_failed",
  "sentAt": "2026-12-10T18:30:00.000Z",
  "order": {
    "orderNumber": "BG-10001", "status": "awaiting_payment", "statusLabel": "Awaiting payment",
    "paymentMethod": "venmo", "paymentMethodLabel": "Venmo",
    "createdAt": "2026-12-10T18:30:00.000Z", "createdAtChicago": "Dec 10, 2026, 12:30 PM CT",
    "currency": "USD", "subtotal": "64.00", "shipping": "8.00", "shippingMethod": "standard", "total": "72.00",
    "customer": { "name": "...", "email": "...", "phone": "... or null" },
    "shippingAddress": { "address1": "...", "address2": null, "city": "...", "state": "TX", "zip": "78701", "country": "US" },
    "items": [ { "title": "...", "variant": "Large", "quantity": 1, "unitPrice": "64.00", "lineTotal": "64.00" } ],
    "cjStatus": "none", "cjOrderId": null,
    "adminUrl": "https://barksandgoods.pages.dev/admin.html#order=BG-10001"
  },
  "extra": { "error": "only for cj_failed" }
}
```

If `ALERT_WEBHOOK_SECRET` is set, the header `X-BG-Signature: sha256=<hex>` is the HMAC-SHA256 of the exact body with that secret. The header `X-BG-Event` holds the event name.

Every alert is sent **once** per order and type. A failed alert is written to the order history and never shown to the customer or slows checkout.

## Step 8: The order database (Cloudflare D1)

The orders live in a free Cloudflare D1 database called `barksandgoods-orders`. Its ID is in `wrangler.toml`. To create it from scratch:

```
npx wrangler d1 create barksandgoods-orders
npx wrangler d1 execute barksandgoods-orders --remote --file db/schema.sql
```

Put the printed `database_id` in `wrangler.toml`. The **order log** is the database itself. To keep a spreadsheet copy, double-click `tools\export-orders.bat`. It saves `logs\orders-log.csv`. Or use **Download order log (CSV)** in admin. The `logs` folder holds customer data and is never committed.

## Step 9: Test on your PC

1. Copy `.dev.vars.example` to `.dev.vars` and fill in at least `ADMIN_TOKEN`.
2. Open a terminal in the project folder (in File Explorer, click the address bar, type `cmd`, press Enter) and run:
   ```
   npx wrangler d1 execute barksandgoods-orders --local --file db/schema.sql
   npx wrangler pages dev . --port 8788
   ```
3. Open http://localhost:8788, add something to the cart, click Checkout, and place a Venmo or bank order.
4. Open http://localhost:8788/admin.html, paste your ADMIN_TOKEN, and try **Mark paid**. With `CJ_DRY_RUN=true`, CJ isn't contacted.
5. Press Ctrl+C in the terminal to stop.
6. Run the automated tests with `node --test "tests/*.test.mjs"`.

## Not done yet

- **Live Stripe keys:** test keys first, then live keys after Stripe verifies your business.
- **Your handles and bank details:** placeholders until you fill them in.
- **CJ product mapping:** 481 of 614 variants are mapped (step 6). Non-CJ items have to be shipped by you.
- **Sales tax:** none is added. Get a Texas sales tax permit (Texas Comptroller), and we can add tax (for example Stripe Tax, or a fixed Texas rate).
- **Customer emails:** customers see everything on the thank-you and order-status pages, but they don't get receipt or shipping emails yet. Resend can do this once your domain is on Cloudflare.
- **Refunds:** Stripe refunds happen in the Stripe dashboard. Venmo, Cash App, PayPal and bank refunds happen in those apps. Admin doesn't do refunds.
- **barksandgoods.com** still points to Shopify. The domain move is planned for after Jan 31, 2027.
