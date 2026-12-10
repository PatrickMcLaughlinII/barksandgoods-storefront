import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
/** Private working folder (gitignored): candidates with costs, prepared orders with addresses, tokens. */
export const WORK = path.join(ROOT, "tools", "dropship", "work");
/** Public file the API builder reads: approved items waiting to be listed in Shopify (no costs). */
export const PENDING_PUBLIC = path.join(ROOT, "data", "pending-listings.json");
