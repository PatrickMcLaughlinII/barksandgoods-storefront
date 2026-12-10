/** GET /api/order-confirmation?order=BG-10001&t=<secret from the thank-you link>: order summary + how to pay. */
import { handleConfirmation } from "../lib/orders.js";
export const onRequestGet = (context) => handleConfirmation(context.request, context.env || {});
