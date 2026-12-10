/** GET /api/checkout-config: which payment methods the checkout page shows, and shipping rates. No secrets. */
import { handleCheckoutConfig } from "../lib/orders.js";
export const onRequestGet = (context) => handleCheckoutConfig(context.request, context.env || {});
