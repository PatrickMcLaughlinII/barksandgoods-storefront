/**
 * Tiny .env loader (no packages). Reads KEY=value lines from the .env file in the
 * project folder. Real environment variables always win over the file.
 * The .env file is in .gitignore, so secrets never get committed.
 */
import fs from "node:fs";
import path from "node:path";

export function parseDotEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, "");
    out[m[1]] = v;
  }
  return out;
}

export function loadDotEnv(root) {
  const file = path.join(root, ".env");
  if (!fs.existsSync(file)) return {};
  const vals = parseDotEnv(fs.readFileSync(file, "utf8"));
  for (const [k, v] of Object.entries(vals)) if (process.env[k] === undefined) process.env[k] = v;
  return vals;
}

export function requireEnv(name, hint) {
  const v = process.env[name];
  if (!v) {
    console.error("Missing " + name + ". " + (hint || "Add it to the .env file in the project folder (see .env.example)."));
    process.exit(2);
  }
  return v;
}
