/** POST /api/orders: place an order (all payment methods). See functions/lib/orders.js. */
import { handleCreateOrder } from "../lib/orders.js";
export const onRequestPost = (context) => handleCreateOrder(context.request, context.env || {}, context);
