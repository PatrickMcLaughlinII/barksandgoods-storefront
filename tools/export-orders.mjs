#!/usr/bin/env node
/**
 * Save the order log to logs/orders-log.csv (opens in Excel / Google Sheets).
 * The orders live in the Cloudflare D1 database; this pulls them with wrangler.
 *
 *   node tools/export-orders.mjs              from your LOCAL test database (wrangler pages dev)
 *   node tools/export-orders.mjs --remote     from the LIVE database
 *   add --append                              keep the file and only add orders that aren't in it yet
 *
 * Or just double-click tools/export-orders.bat (live database, rewrite the file).
 * logs/ is in .gitignore because it holds customer names and addresses. Don't share it.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ORDER_LOG_SQL, ordersToCsv, csvCell } from "../functions/lib/csv.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DB_NAME = "barksandgoods-orders";

export function parseWranglerJson(stdout) {
  const i = stdout.indexOf("[");
  if (i < 0) throw new Error("wrangler returned no JSON");
  const data = JSON.parse(stdout.slice(i));
  return (data[0] && data[0].results) || [];
}

/** Keep the existing file and add only rows whose order number isn't already in it. */
export function appendCsv(existing, rows) {
  const have = new Set(existing.split(/\r?\n/).slice(1).map((l) => l.split(",")[0]).filter(Boolean));
  const fresh = rows.filter((r) => !have.has(csvCell(r.order_number)));
  return { text: existing.replace(/\s*$/, "\r\n") + (fresh.length ? ordersToCsv(fresh, { header: false }) : ""), added: fresh.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const remote = process.argv.includes("--remote");
  const append = process.argv.includes("--append");
  const cmd = "npx wrangler d1 execute " + DB_NAME + " " + (remote ? "--remote" : "--local") + " --json --command \"" + ORDER_LOG_SQL + "\"";
  const r = spawnSync(cmd, { cwd: ROOT, shell: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) { console.error("wrangler failed:\n" + (r.stderr || r.stdout)); process.exit(1); }
  const rows = parseWranglerJson(r.stdout);
  const out = path.join(ROOT, "logs", "orders-log.csv");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (append && fs.existsSync(out)) {
    const { text, added } = appendCsv(fs.readFileSync(out, "utf8"), rows);
    fs.writeFileSync(out, text);
    console.log("Added " + added + " new order(s) to logs/orders-log.csv (" + (remote ? "live" : "local") + " database).");
  } else {
    fs.writeFileSync(out, "\uFEFF" + ordersToCsv(rows));
    console.log("Wrote " + rows.length + " order(s) to logs/orders-log.csv (" + (remote ? "live" : "local") + " database).");
  }
}
