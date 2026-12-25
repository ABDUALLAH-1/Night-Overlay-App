// ============================================================
// Night Town API - In-memory MongoDB stand-in for unit tests
// Covers the query and update operators the services use. Every call yields
// first, so racing requests interleave as they would against a real server,
// and each write then runs as one step, like Mongo's single-document writes.
// ============================================================

const tick = () => new Promise((resolve) => setImmediate(resolve));

function getPath(doc, path) {
  return path.split('.').reduce((value, key) => (value == null ? undefined : value[key]), doc);
}

function setPath(doc, path, value) {
  const keys = path.split('.');
  let target = doc;
  for (const key of keys.slice(0, -1)) {
    if (target[key] == null || typeof target[key] !== 'object') target[key] = {};
    target = target[key];
  }
  target[keys[keys.length - 1]] = value;
}

function equals(a, b) {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

function valueMatches(value, cond) {
  const isOperator = cond && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof RegExp)
    && Object.keys(cond).some((k) => k.startsWith('$'));
  if (!isOperator) {
    if (Array.isArray(value)) return value.some((v) => equals(v, cond));
    return equals(value, cond);
  }
  return Object.entries(cond).every(([op, arg]) => {
    switch (op) {
      case '$exists': return (value !== undefined) === Boolean(arg);
      case '$ne': return Array.isArray(value) ? !value.some((v) => equals(v, arg)) : !equals(value, arg);
      case '$in': return arg.some((a) => equals(value, a));
      case '$nin': return !arg.some((a) => equals(value, a));
      case '$gte': return value != null && value >= arg;
      case '$gt': return value != null && value > arg;
      case '$lte': return value != null && value <= arg;
      case '$lt': return value != null && value < arg;
      case '$regex': {
        const re = arg instanceof RegExp ? arg : new RegExp(arg, cond.$options || '');
        return typeof value === 'string' && re.test(value);
      }
      case '$options': return true;
      default: throw new Error(`memoryDb: unsupported operator ${op}`);
    }
  });
}

// Dotted paths through arrays ('suspects.citizenId') match any element, as in Mongo.
function arrayPathValues(doc, path) {
  return path.split('.').reduce((values, key) => values.flatMap((value) => {
    if (value == null) return [];
    return Array.isArray(value) ? value.map((item) => item?.[key]) : [value[key]];
  }), [doc]);
}

function matches(doc, filter = {}) {
  return Object.entries(filter).every(([key, cond]) => {
    if (key === '$or') return cond.some((sub) => matches(doc, sub));
    if (key === '$and') return cond.every((sub) => matches(doc, sub));
    const value = getPath(doc, key);
    if (value === undefined && key.includes('.')) {
      const nested = arrayPathValues(doc, key).filter((v) => v !== undefined);
      if (nested.length) return nested.some((v) => valueMatches(v, cond));
    }
    return valueMatches(value, cond);
  });
}

function applyUpdate(doc, update, inserting) {
  for (const [path, value] of Object.entries(update.$set || {})) setPath(doc, path, value);
  for (const path of Object.keys(update.$unset || {})) {
    const keys = path.split('.');
    const parent = keys.length === 1 ? doc : getPath(doc, keys.slice(0, -1).join('.'));
    if (parent && typeof parent === 'object') delete parent[keys[keys.length - 1]];
  }
  for (const [path, amount] of Object.entries(update.$inc || {})) setPath(doc, path, (getPath(doc, path) ?? 0) + amount);
  for (const [path, value] of Object.entries(update.$push || {})) {
    const list = getPath(doc, path) || [];
    setPath(doc, path, [...list, value]);
  }
  for (const [path, value] of Object.entries(update.$addToSet || {})) {
    const list = getPath(doc, path) || [];
    const same = (item) => item === value || (value && typeof value === 'object' && JSON.stringify(item) === JSON.stringify(value));
    if (!list.some(same)) setPath(doc, path, [...list, value]);
  }
  for (const [path, value] of Object.entries(update.$pull || {})) {
    const list = getPath(doc, path);
    const condition = value && typeof value === 'object';
    if (list) setPath(doc, path, list.filter((item) => (condition ? !matches(item, value) : item !== value)));
  }
  if (inserting) for (const [path, value] of Object.entries(update.$setOnInsert || {})) setPath(doc, path, value);
}

function seedFromFilter(filter) {
  const doc = {};
  for (const [key, cond] of Object.entries(filter)) {
    if (!key.startsWith('$') && (cond === null || typeof cond !== 'object' || cond instanceof Date)) setPath(doc, key, cond);
  }
  return doc;
}

const clone = (doc) => (doc ? structuredClone(doc) : null);

class Cursor {
  constructor(docs) {
    this.docs = docs;
  }
  sort(spec) {
    const entries = Object.entries(spec);
    this.docs.sort((a, b) => {
      for (const [key, dir] of entries) {
        const av = getPath(a, key);
        const bv = getPath(b, key);
        if (av < bv) return -dir;
        if (av > bv) return dir;
      }
      return 0;
    });
    return this;
  }
  skip(n) {
    this.docs = this.docs.slice(n);
    return this;
  }
  limit(n) {
    if (n > 0) this.docs = this.docs.slice(0, n);
    return this;
  }
  project() {
    return this;
  }
  async toArray() {
    await tick();
    return this.docs.map(clone);
  }
}

class MemoryCollection {
  constructor(name, { failWrites = false } = {}) {
    this.name = name;
    this.docs = [];
    this.uniqueKeys = [];
    this.failWrites = failWrites;
    this.nextId = 1;
  }

  checkUnique(candidate, ignore) {
    // Each entry is one index; a compound index is unique over all its fields together.
    for (const keys of this.uniqueKeys) {
      const values = keys.map((key) => getPath(candidate, key));
      if (values.every((value) => value === undefined)) continue;
      if (this.docs.some((d) => d !== ignore && keys.every((key, i) => equals(getPath(d, key), values[i])))) {
        const err = new Error(`E11000 duplicate key error collection: ${this.name} index: ${keys.join(',')}`);
        err.code = 11000;
        throw err;
      }
    }
  }

  insertRaw(doc) {
    const stored = { _id: doc._id ?? `${this.name}_${this.nextId++}`, ...structuredClone(doc) };
    this.checkUnique(stored);
    this.docs.push(stored);
    return stored;
  }

  async createIndex(spec, options = {}) {
    if (options.unique) this.uniqueKeys.push(Object.keys(spec));
    return Object.keys(spec).join('_');
  }

  find(filter = {}) {
    return new Cursor(this.docs.filter((d) => matches(d, filter)));
  }

  async findOne(filter = {}) {
    await tick();
    return clone(this.docs.find((d) => matches(d, filter)));
  }

  async countDocuments(filter = {}) {
    await tick();
    return this.docs.filter((d) => matches(d, filter)).length;
  }

  async insertOne(doc) {
    await tick();
    if (this.failWrites) throw new Error(`${this.name} write failed`);
    const stored = this.insertRaw(doc);
    doc._id = stored._id;
    return { acknowledged: true, insertedId: stored._id };
  }

  async insertMany(list) {
    await tick();
    const ids = list.map((doc) => this.insertRaw(doc)._id);
    return { acknowledged: true, insertedCount: ids.length };
  }

  async updateOne(filter, update, options = {}) {
    await tick();
    if (this.failWrites) throw new Error(`${this.name} write failed`);
    const doc = this.docs.find((d) => matches(d, filter));
    if (doc) {
      const next = structuredClone(doc);
      applyUpdate(next, update, false);
      this.checkUnique(next, doc);
      for (const key of Object.keys(doc)) if (!(key in next)) delete doc[key];
      Object.assign(doc, next);
      return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
    }
    if (options.upsert) {
      const created = seedFromFilter(filter);
      applyUpdate(created, update, true);
      this.insertRaw(created);
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
    }
    return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
  }

  async updateMany(filter, update) {
    await tick();
    if (this.failWrites) throw new Error(`${this.name} write failed`);
    const hits = this.docs.filter((d) => matches(d, filter));
    for (const doc of hits) applyUpdate(doc, update, false);
    return { matchedCount: hits.length, modifiedCount: hits.length };
  }

  async findOneAndUpdate(filter, update, options = {}) {
    await tick();
    if (this.failWrites) throw new Error(`${this.name} write failed`);
    const doc = this.docs.find((d) => matches(d, filter));
    if (!doc) return null;
    const before = clone(doc);
    applyUpdate(doc, update, false);
    return options.returnDocument === 'after' ? clone(doc) : before;
  }

  async deleteOne(filter) {
    await tick();
    const index = this.docs.findIndex((d) => matches(d, filter));
    if (index === -1) return { deletedCount: 0 };
    this.docs.splice(index, 1);
    return { deletedCount: 1 };
  }

  async deleteMany(filter) {
    await tick();
    const before = this.docs.length;
    this.docs = this.docs.filter((d) => !matches(d, filter));
    return { deletedCount: before - this.docs.length };
  }
}

/**
 * A database whose collections spring into existence on first use.
 * `seed` maps collection names to documents; `failing` names collections
 * whose writes throw.
 */
function createMemoryDb(seed = {}, { failing = [] } = {}) {
  const collections = new Map();
  const db = {
    collection(name) {
      if (!collections.has(name)) collections.set(name, new MemoryCollection(name, { failWrites: failing.includes(name) }));
      return collections.get(name);
    },
    listCollections() {
      return { toArray: async () => [...collections.keys()].map((name) => ({ name })) };
    },
    docs: (name) => db.collection(name).docs,
  };
  for (const [name, docs] of Object.entries(seed)) docs.forEach((doc) => db.collection(name).insertRaw(doc));
  return db;
}

module.exports = { createMemoryDb };
