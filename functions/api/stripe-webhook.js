/**
 * POST /api/stripe-webhook: Stripe tells us a card payment finished.
 * The Stripe-Signature header is checked with STRIPE_WEBHOOK_SECRET (HMAC-SHA256, 5-minute window,
 * constant-time compare). A paid order is marked paid once, then sent to CJ.
 */
import { handleStripeWebhook } from "../lib/orders.js";
export const onRequestPost = (context) => handleStripeWebhook(context.request, context.env || {}, context);
