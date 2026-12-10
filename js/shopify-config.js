/**
 * Barks & Goods — Shopify settings
 * ------------------------------------------------------------------
 * This is the ONLY file you normally need to edit.
 * Everything works right now with no changes: checkout goes straight
 * to your real Shopify checkout using Shopify "cart permalinks".
 *
 * OPTIONAL UPGRADE: paste your public Storefront API access token
 * below (see README.md, "Connect the Storefront API") to get live
 * prices/stock and Shopify-managed carts.
 */
window.BNG_CONFIG = Object.freeze({
  /** Shopify domain for product pages, cart and checkout. Keep this on the permanent myshopify.com address so checkout keeps working when barksandgoods.com points at this custom storefront. */
  storeDomain: "hgbdzb-sn.myshopify.com",

  /** Your permanent Shopify domain (used for the Storefront API). */
  myshopifyDomain: "hgbdzb-sn.myshopify.com",

  /**
   * Public Storefront API access token (safe to use in a browser — it is
   * NOT your Admin API token). Leave as "" to use zero-config mode.
   */
  storefrontAccessToken: "",

  /** Storefront API version (Shopify releases a new one every quarter). */
  storefrontApiVersion: "2026-10",

  /** Free-shipping progress bars (top strip + cart). Read from your Shopify
   *  shipping settings: General profile > Domestic > Standard is $0.00 when
   *  the order is $70.00 or more (otherwise $8.00). If you change that rate
   *  in Shopify, change this number too. Set to 0 to hide the bars. */
  freeShippingThreshold: 70,

  /** Currency/locale used to format prices. */
  currency: "USD",
  locale: "en-US",

  /** CHECKOUT MODE
   *  "custom":  the Checkout button opens this site's own checkout page (checkout.html) with
   *             Card (Stripe), Venmo, Cash App, PayPal and Bank transfer. Needs the Cloudflare
   *             Functions + database (see CHECKOUT-SETUP.md).
   *  "shopify": the original behavior: checkout on your Shopify store (cart permalinks).
   *  Switch back to "shopify" any time; nothing else needs changing. */
  checkoutMode: "shopify",

  /** Referral code attached to cart-permalink checkouts. Shows up as a
   *  referral code in the order's Conversion summary in Shopify admin. */
  checkoutRef: "custom_storefront",

  /** The 3 products shown in the hero collage, in order (real product handles).
   *  The first one gets the big tile. */
  heroHandles: [
    "xena-wanderlust-dog-leash-collection",
    "elevated-linen-dog-sofa-bed-for-large-dogs",
    "43-3-inch-farmhouse-dog-crate-furniture-with-rotating-food-bowls"
  ],

  /** Product featured in the "Why dog parents love us" spotlight. */
  spotlightHandle: "luxury-dog-bed-for-small-dogs-hidden-storage-soft-foam-couch-modern-pet-furniture-gray",

  /** Products pinned to the top of the "Featured" sort. */
  featuredHandles: [
    "step-in-harness-olive-green",
    "rope-leash-natural",
    "camo-nylon-dog-harness-and-leash-set",
    "extra-warm-dog-and-cat-cable-knit-sweater-pink",
    "pawhut-small-dog-sofa-with-storage",
    "fruit-fleece-hoodie-for-small-dogs",
    "bandana-hunter",
    "happy-tummy-pumpkin-ginger-probiotic-dog-treats-made-in-usa"
  ],

  /** Extra product handles to hide from this storefront (they stay on Shopify). */
  hiddenHandles: [],

  /** How many products to show before "Load more". */
  pageSize: 12,

  /** Newsletter: posts to Shopify's built-in customer signup form
   *  (shows up in Shopify admin > Customers, tagged "newsletter"). */
  newsletter: { enabled: true, tags: "newsletter,custom-storefront" },

  /** Pop-up signup box. Shows once per visitor after a short delay, and
   *  never again once it's closed or they sign up. Uses the same Shopify
   *  signup as the newsletter above. enabled: false turns it off. */
  newsletterPopup: {
    enabled: true,
    delaySeconds: 25,
    title: "Join the pack",
    text: "New goods, restocks and members-first deals, a few times a month. No spam."
  },

  /** "Questions? Message us" button (bottom-right corner).
   *  email: the store's contact email (an "email us" link, and where
   *  "Write a review" emails go). shopifyContactForm: true sends the
   *  message form to your Shopify store's own Contact form, which emails
   *  you just like the Contact page on your Shopify site. */
  contact: {
    widget: true,
    email: "pmclaughlin729@gmail.com",
    shopifyContactForm: true
  },

  /** Reviews in Quick View (and stars on product cards). They come from
   *  data/reviews.json, which you edit. It starts empty, so every product
   *  says "Be the first to review". */
  reviews: { enabled: true, source: "data/reviews.json" },

  /** Google Analytics 4. PLACEHOLDER: off until you paste your
   *  Measurement ID, e.g. "G-ABC123XYZ9" (GA4 > Admin > Data streams). */
  googleAnalyticsId: "",

  /** Print hook events to the browser console (handy while testing). */
  debug: false
});
