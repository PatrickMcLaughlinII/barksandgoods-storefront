/**
 * Runs before the functions listed in _routes.json. Its one job: never serve private project files
 * (secrets, tools, tests, logs, database schema) even if they were uploaded with the site.
 */
export const PRIVATE_PATHS = [
  /^\/\.dev\.vars/i, /^\/\.env/i, /^\/\.cj-api-key/i, /^\/\.admin-token/i, /^\/\.git/i, /^\/\.wrangler/i,
  /^\/wrangler\.toml$/i, /^\/(tools|tests|server|db|logs|node_modules)(\/|$)/i, /^\/data\/cj-variant-map\.json$/i,
  /^\/functions(\/|$)/i, /^\/CHECKOUT-SETUP\.md$/i,
];
export const isPrivatePath = (p) => PRIVATE_PATHS.some((re) => re.test(p));

export async function onRequest(context) {
  let p = "/";
  try { p = decodeURIComponent(new URL(context.request.url).pathname); } catch { /* keep "/" */ }
  if (isPrivatePath(p)) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
  return context.next();
}
