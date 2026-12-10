#!/usr/bin/env node
/**
 * Barks & Goods - Render.com (or any Node host) version of the site.
 *
 * Cloudflare Pages runs functions/api/order-status.js by itself. Render's free
 * *static site* type cannot run code, so on Render create a free *Web Service* instead:
 *   Build command:  (leave empty)
 *   Start command:  node server/render-server.mjs
 *   Environment:    JARVIS_API_KEY, SHOPIFY_ADMIN_TOKEN (or SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET)
 * It serves the static files and /api/order-status with the exact same code.
 * Note: Render's free web services go to sleep when idle, so the first visit after a quiet spell is slow.
 *
 * Local test:  node server/render-server.mjs   then open http://localhost:8080
 * Needs Node 18 or newer. No packages to install.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleOrderStatus } from "../functions/api/order-status.js";
import { loadDotEnv } from "../tools/dropship/lib/env.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
loadDotEnv(ROOT);
const PORT = Number(process.env.PORT) || 8080;

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".xml": "application/xml",
};
// Never serve these, even though they sit in the folder.
const BLOCKED = [/^\/\.env/, /^\/\.git/, /^\/tools\/dropship\/work\//, /^\/node_modules\//];

async function toWebRequest(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  return new Request("http://" + (req.headers.host || "localhost") + req.url, {
    method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
  });
}

export function createServer(env = process.env) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname === "/api/order-status") {
        const r = await handleOrderStatus(await toWebRequest(req), env);
        res.writeHead(r.status, Object.fromEntries(r.headers));
        res.end(Buffer.from(await r.arrayBuffer()));
        return;
      }
      let p = decodeURIComponent(url.pathname);
      if (p.endsWith("/")) p += "index.html";
      if (BLOCKED.some((re) => re.test(p))) { res.writeHead(404); res.end("Not found"); return; }
      const file = path.join(ROOT, path.normalize(p));
      if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain" }); res.end("Not found"); return;
      }
      const ext = path.extname(file).toLowerCase();
      const headers = { "Content-Type": TYPES[ext] || "application/octet-stream", "X-Content-Type-Options": "nosniff" };
      if (p.startsWith("/api/") || p === "/llms.txt") Object.assign(headers, { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" });
      res.writeHead(200, headers);
      if (req.method === "HEAD") return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (err) {
      console.error(err);
      res.writeHead(500); res.end("Server error");
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createServer().listen(PORT, () => console.log("Barks & Goods running at http://localhost:" + PORT));
}
