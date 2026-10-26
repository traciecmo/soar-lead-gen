// SQLite document store on Node's built-in node:sqlite. JSON documents per collection with
// expression indexes for tenant scoping and UNIQUE indexes for duplicate prevention.
import { DatabaseSync } from 'node:sqlite';
import { COLLECTIONS } from './schema.js';
import { AppError } from '../core/util.js';

const IDENT = /^[a-z_]+$/;
const col = (k) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new Error(`Bad field name ${k}`);
  return `json_extract(data, '$.${k}')`;
};

// Versioned migrations. Never edit an applied migration; append a new one.
export const MIGRATIONS = [
  {
    version: 1,
    name: 'initial collections',
    up(db) {
      for (const [c, spec] of Object.entries(COLLECTIONS)) {
        if (!IDENT.test(c)) throw new Error(c);
        db.exec(`CREATE TABLE IF NOT EXISTS ${c} (id TEXT PRIMARY KEY, data TEXT NOT NULL CHECK (json_valid(data)))`);
        for (const f of spec.index || []) db.exec(`CREATE INDEX IF NOT EXISTS ix_${c}_${f} ON ${c} (${col(f)})`);
        (spec.unique || []).forEach((fields, i) => {
          db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ux_${c}_${i} ON ${c} (${fields.map(col).join(', ')}) WHERE ${fields.map((f) => `${col(f)} IS NOT NULL AND ${col(f)} <> ''`).join(' AND ')}`);
        });
      }
    },
  },
  {
    version: 2,
    name: 'audit append-only trigger',
    up(db) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;`);
      db.exec(`CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;`);
    },
  },
  {
    version: 3,
    name: 'unique audit sequence per organization',
    up(db) {
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ux_audit_0 ON audit (json_extract(data, '$.orgId'), json_extract(data, '$.seq'))`);
    },
  },
];

export class SqliteStore {
  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
    this.kind = 'sqlite';
  }
  migrate() {
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)');
    const done = new Set(this.db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));
    const applied = [];
    for (const m of MIGRATIONS) {
      if (done.has(m.version)) continue;
      this.db.exec('BEGIN IMMEDIATE');
      try {
        m.up(this.db);
        this.db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, new Date().toISOString());
        this.db.exec('COMMIT');
        applied.push(m.version);
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
    }
    return { applied };
  }
  #t(c) {
    if (!COLLECTIONS[c] || !IDENT.test(c)) throw new Error(`Unknown collection ${c}`);
    return c;
  }
  #where(filter = {}) {
    const parts = [], params = [];
    for (const [k, v] of Object.entries(filter)) {
      if (v === null) parts.push(`${col(k)} IS NULL`);
      else if (Array.isArray(v)) {
        if (!v.length) { parts.push('0'); continue; }
        parts.push(`${col(k)} IN (${v.map(() => '?').join(',')})`);
        params.push(...v.map(enc));
      } else { parts.push(`${col(k)} = ?`); params.push(enc(v)); }
    }
    return { sql: parts.length ? `WHERE ${parts.join(' AND ')}` : '', params };
  }
  #wrap(fn) {
    try { return fn(); } catch (e) {
      if (String(e.message).includes('UNIQUE constraint failed')) throw new AppError(409, 'duplicate', 'Duplicate record');
      throw e;
    }
  }
  async insert(c, doc) {
    if (!doc.id) throw new Error('id required');
    this.#wrap(() => this.db.prepare(`INSERT INTO ${this.#t(c)} (id, data) VALUES (?, ?)`).run(doc.id, JSON.stringify(doc)));
    return JSON.parse(JSON.stringify(doc));
  }
  async get(c, id) {
    const r = this.db.prepare(`SELECT data FROM ${this.#t(c)} WHERE id = ?`).get(id);
    return r ? JSON.parse(r.data) : null;
  }
  async find(c, filter = {}, { limit, order } = {}) {
    const w = this.#where(filter);
    let sql = `SELECT data FROM ${this.#t(c)} ${w.sql}`;
    if (order) sql += ` ORDER BY ${col(order[0])} ${order[1] === 'desc' ? 'DESC' : 'ASC'}`;
    if (limit) sql += ` LIMIT ${Math.max(1, Math.floor(Number(limit)))}`;
    return this.db.prepare(sql).all(...w.params).map((r) => JSON.parse(r.data));
  }
  async findOne(c, filter) {
    return (await this.find(c, filter, { limit: 1 }))[0] || null;
  }
  async count(c, filter) {
    const w = this.#where(filter);
    return this.db.prepare(`SELECT COUNT(*) n FROM ${this.#t(c)} ${w.sql}`).get(...w.params).n;
  }
  async update(c, id, patch, when) {
    const t = this.#t(c);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r = this.db.prepare(`SELECT data FROM ${t} WHERE id = ?`).get(id);
      if (!r) { this.db.exec('ROLLBACK'); return null; }
      const cur = JSON.parse(r.data);
      if (when && !Object.entries(when).every(([k, v]) => (v === null ? cur[k] == null : Array.isArray(v) ? v.includes(cur[k]) : cur[k] === v))) { this.db.exec('ROLLBACK'); return null; }
      const next = { ...cur, ...JSON.parse(JSON.stringify(patch)), id };
      this.#wrap(() => this.db.prepare(`UPDATE ${t} SET data = ? WHERE id = ?`).run(JSON.stringify(next), id));
      this.db.exec('COMMIT');
      return next;
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch {}
      throw e;
    }
  }
  async replace(c, id, doc) {
    const res = this.#wrap(() => this.db.prepare(`UPDATE ${this.#t(c)} SET data = ? WHERE id = ?`).run(JSON.stringify({ ...doc, id }), id));
    return res.changes ? doc : null;
  }
  async delete(c, id) {
    return this.db.prepare(`DELETE FROM ${this.#t(c)} WHERE id = ?`).run(id).changes > 0;
  }
  close() { this.db.close(); }
}
const enc = (v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v);
