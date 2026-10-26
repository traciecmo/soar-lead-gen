// In-memory document store (tests + browser preview). Same async contract as the SQLite store.
import { COLLECTIONS, uniqueKey } from './schema.js';
import { AppError, clone } from '../core/util.js';

const matches = (doc, filter) => Object.entries(filter || {}).every(([k, v]) => (v === null ? doc[k] == null : Array.isArray(v) ? v.includes(doc[k]) : doc[k] === v));

export class MemoryStore {
  constructor() {
    this.data = Object.fromEntries(Object.keys(COLLECTIONS).map((c) => [c, new Map()]));
    this.kind = 'memory';
  }
  #coll(c) {
    const m = this.data[c];
    if (!m) throw new Error(`Unknown collection ${c}`);
    return m;
  }
  #checkUnique(c, doc, ignoreId) {
    for (const fields of COLLECTIONS[c].unique || []) {
      const key = uniqueKey(doc, fields);
      if (!key) continue;
      for (const other of this.#coll(c).values()) {
        if (other.id !== ignoreId && uniqueKey(other, fields) === key) throw new AppError(409, 'duplicate', `Duplicate ${c} (${fields.join(', ')})`, { existingId: other.id, fields });
      }
    }
  }
  async insert(c, doc) {
    if (!doc.id) throw new Error('id required');
    if (this.#coll(c).has(doc.id)) throw new AppError(409, 'duplicate', 'Duplicate id');
    this.#checkUnique(c, doc);
    this.#coll(c).set(doc.id, clone(doc));
    return clone(doc);
  }
  async get(c, id) {
    return clone(this.#coll(c).get(id) || null);
  }
  async find(c, filter = {}, { limit, order } = {}) {
    let out = [...this.#coll(c).values()].filter((d) => matches(d, filter));
    if (order) {
      const [k, dir] = order;
      out.sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (dir === 'desc' ? -1 : 1));
    }
    if (limit) out = out.slice(0, limit);
    return out.map(clone);
  }
  async findOne(c, filter) {
    return (await this.find(c, filter, { limit: 1 }))[0] || null;
  }
  async count(c, filter) {
    return [...this.#coll(c).values()].filter((d) => matches(d, filter)).length;
  }
  // Conditional update: applies only when current doc matches `when` (compare-and-set).
  async update(c, id, patch, when) {
    const cur = this.#coll(c).get(id);
    if (!cur) return null;
    if (when && !matches(cur, when)) return null;
    const next = { ...cur, ...clone(patch), id };
    this.#checkUnique(c, next, id);
    this.#coll(c).set(id, next);
    return clone(next);
  }
  async replace(c, id, doc) {
    if (!this.#coll(c).has(id)) return null;
    this.#checkUnique(c, doc, id);
    this.#coll(c).set(id, clone({ ...doc, id }));
    return clone(doc);
  }
  async delete(c, id) {
    return this.#coll(c).delete(id);
  }
  async migrate() { return { applied: [] }; }
}
