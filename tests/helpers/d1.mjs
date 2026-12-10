/**
 * A tiny stand-in for Cloudflare D1 built on Node's built-in SQLite (node:sqlite), so the tests run the
 * real db/schema.sql and the real SQL. Supports prepare().bind().first()/all()/run() and batch().
 */
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const fix = (args) => args.map((a) => (a === undefined ? null : typeof a === "boolean" ? (a ? 1 : 0) : a));

class Stmt {
  constructor(db, sql, args = []) { this.db = db; this.sql = sql; this.args = args; }
  bind(...args) { return new Stmt(this.db, this.sql, fix(args)); }
  async first(col) { const r = this.db.prepare(this.sql).get(...this.args); if (!r) return null; const o = { ...r }; return col ? o[col] : o; }
  async all() { return { success: true, results: this.db.prepare(this.sql).all(...this.args).map((r) => ({ ...r })), meta: {} }; }
  async run() { const r = this.db.prepare(this.sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; }
  _runSync() { const r = this.db.prepare(this.sql).run(...this.args); return { success: true, meta: { changes: Number(r.changes) } }; }
}

export function makeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(fs.readFileSync(path.join(ROOT, "db", "schema.sql"), "utf8"));
  return {
    _raw: db,
    prepare: (sql) => new Stmt(db, sql),
    async batch(stmts) {
      db.exec("BEGIN");
      try { const out = stmts.map((s) => s._runSync()); db.exec("COMMIT"); return out; }
      catch (e) { db.exec("ROLLBACK"); throw e; }
    },
    async exec(sql) { db.exec(sql); return { count: 1 }; },
  };
}

/** ctx with waitUntil that collects background work so a test can await it. */
export function makeCtx() {
  const tasks = [];
  return { waitUntil: (p) => tasks.push(p), settle: () => Promise.all(tasks), tasks };
}
