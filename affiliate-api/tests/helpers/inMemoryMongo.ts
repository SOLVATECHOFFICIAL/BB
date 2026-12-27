import type { ClientSession, Db, IndexDescription, MongoClient } from 'mongodb';
import type { MongoContext } from '../../src/db/mongoClient.ts';

type Doc = Record<string, unknown>;

interface IndexRule {
  key: Record<string, number>;
  unique: boolean;
  sparse: boolean;
  partialFilterExpression?: Doc;
}

function clone<T>(val: T): T {
  if (val instanceof Date) return new Date(val.getTime()) as T;
  if (Array.isArray(val)) return val.map((v) => clone(v)) as T;
  if (val && typeof val === 'object') {
    const out: Doc = {};
    for (const [k, v] of Object.entries(val as Doc)) {
      out[k] = clone(v);
    }
    return out as T;
  }
  return val;
}

function matchesFilter(doc: Doc, filter: Doc): boolean {
  for (const [key, cond] of Object.entries(filter)) {
    const val = doc[key];
    if (cond && typeof cond === 'object' && !(cond instanceof Date) && !Array.isArray(cond)) {
      const ops = cond as Doc;
      if ('$gte' in ops) {
        if (typeof val !== 'number' || typeof ops.$gte !== 'number' || val < ops.$gte) return false;
      }
      if ('$in' in ops && Array.isArray(ops.$in)) {
        if (!ops.$in.includes(val)) return false;
      }
      if ('$ne' in ops) {
        if (val === ops.$ne) return false;
      }
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

function makeDupError(colName: string, keys: string[]): Error & { code: number } {
  const err = new Error(`E11000 duplicate key error collection: ${colName} index: ${keys.join('_')}`) as Error & {
    code: number;
  };
  err.code = 11000;
  return err;
}

function matchesPartialFilter(doc: Doc, filter: Doc): boolean {
  for (const [key, cond] of Object.entries(filter)) {
    const val = doc[key];
    if (cond && typeof cond === 'object' && !(cond instanceof Date) && !Array.isArray(cond)) {
      const ops = cond as Doc;
      if ('$type' in ops) {
        if (ops.$type === 'string' && typeof val !== 'string') return false;
        if (ops.$type === 'number' && typeof val !== 'number') return false;
        if (ops.$type === 'bool' && typeof val !== 'boolean') return false;
        if (ops.$type === 'object' && (!val || typeof val !== 'object' || Array.isArray(val))) return false;
      }
      if ('$exists' in ops) {
        const exists = val !== undefined;
        if (Boolean(ops.$exists) !== exists) return false;
      }
      if ('$ne' in ops && val === ops.$ne) return false;
      if ('$eq' in ops && val !== ops.$eq) return false;
    } else if (val !== cond) {
      return false;
    }
  }
  return true;
}

function checkUniqueConstraints(
  colName: string,
  docs: Doc[],
  candidate: Doc,
  rules: IndexRule[],
  ignoreId?: unknown
): void {
  for (const rule of rules) {
    if (!rule.unique) continue;
    if (rule.partialFilterExpression && !matchesPartialFilter(candidate, rule.partialFilterExpression)) {
      continue;
    }
    const keys = Object.keys(rule.key);
    const values = keys.map((k) => candidate[k]);
    if (rule.sparse && values.every((v) => v === undefined || v === null)) {
      continue;
    }
    for (const existing of docs) {
      if (ignoreId !== undefined && existing._id === ignoreId) continue;
      if (rule.partialFilterExpression && !matchesPartialFilter(existing, rule.partialFilterExpression)) {
        continue;
      }
      const exValues = keys.map((k) => existing[k]);
      if (rule.sparse && exValues.every((v) => v === undefined || v === null)) {
        continue;
      }
      const same = keys.every((_k, idx) => exValues[idx] === values[idx]);
      if (same) {
        throw makeDupError(colName, keys);
      }
    }
  }
}

export function createInMemoryMongoContext(): MongoContext {
  let collections = new Map<string, Doc[]>();
  const indexRules = new Map<string, IndexRule[]>();

  // Serialized mutex to faithfully emulate snapshot-isolation ACID write conflicts.
  let txQueue: Promise<unknown> = Promise.resolve();

  function getStore(name: string): Doc[] {
    let arr = collections.get(name);
    if (!arr) {
      arr = [];
      collections.set(name, arr);
    }
    return arr;
  }

  function getRules(name: string): IndexRule[] {
    const existing = indexRules.get(name);
    if (existing) return existing;
    const base: IndexRule[] = [{ key: { _id: 1 }, unique: true, sparse: false }];
    indexRules.set(name, base);
    return base;
  }

  function makeCursor(items: Doc[]) {
    let current = items.map((d) => clone(d));
    const cursor = {
      sort(spec: Record<string, number>) {
        const entries = Object.entries(spec);
        current.sort((a, b) => {
          for (const [field, dir] of entries) {
            const av = a[field];
            const bv = b[field];
            const an = av instanceof Date ? av.getTime() : (av as number | string);
            const bn = bv instanceof Date ? bv.getTime() : (bv as number | string);
            if (an < bn) return dir >= 0 ? -1 : 1;
            if (an > bn) return dir >= 0 ? 1 : -1;
          }
          return 0;
        });
        return cursor;
      },
      skip(n: number) {
        current = current.slice(n);
        return cursor;
      },
      limit(n: number) {
        current = current.slice(0, n);
        return cursor;
      },
      async toArray() {
        return current.map((d) => clone(d));
      },
    };
    return cursor;
  }

  const fakeDb = {
    async command(cmd: Doc) {
      if (cmd.ping) return { ok: 1 };
      if (cmd.collMod) return { ok: 1 };
      return { ok: 1 };
    },
    listCollections() {
      return {
        async toArray() {
          return [...collections.keys()].map((name) => ({ name }));
        },
      };
    },
    async createCollection(name: string) {
      getStore(name);
      getRules(name);
    },
    collection(name: string) {
      return {
        async createIndexes(descs: IndexDescription[]) {
          const rules = getRules(name);
          for (const desc of descs) {
            rules.push({
              key: desc.key as Record<string, number>,
              unique: Boolean(desc.unique),
              sparse: Boolean(desc.sparse),
              ...(desc.partialFilterExpression
                ? { partialFilterExpression: clone(desc.partialFilterExpression as Doc) }
                : {}),
            });
          }
        },
        async findOne(filter: Doc) {
          const hit = getStore(name).find((d) => matchesFilter(d, filter));
          return hit ? clone(hit) : null;
        },
        find(filter: Doc = {}, options?: { projection?: Record<string, number> }) {
          let matched = getStore(name).filter((d) => matchesFilter(d, filter));
          if (options?.projection) {
            const includeKeys = Object.entries(options.projection)
              .filter(([, v]) => v === 1)
              .map(([k]) => k);
            if (includeKeys.length > 0) {
              matched = matched.map((doc) => {
                const projected: Doc = { _id: doc._id };
                for (const k of includeKeys) {
                  if (k in doc) projected[k] = doc[k];
                }
                return projected;
              });
            }
          }
          return makeCursor(matched);
        },
        async countDocuments(filter: Doc = {}) {
          return getStore(name).filter((d) => matchesFilter(d, filter)).length;
        },
        aggregate(pipeline: Doc[] = []) {
          let items = getStore(name).map((d) => clone(d));
          for (const stage of pipeline) {
            if (stage.$match && typeof stage.$match === 'object') {
              items = items.filter((d) => matchesFilter(d, stage.$match as Doc));
            } else if (stage.$group && typeof stage.$group === 'object') {
              const spec = stage.$group as Doc;
              const acc: Doc = { _id: spec._id ?? null };
              for (const [outKey, expr] of Object.entries(spec)) {
                if (outKey === '_id') continue;
                if (expr && typeof expr === 'object' && '$sum' in (expr as Doc)) {
                  const sumExpr = (expr as Doc).$sum;
                  if (typeof sumExpr === 'string' && sumExpr.startsWith('$')) {
                    const field = sumExpr.slice(1);
                    acc[outKey] = items.reduce(
                      (total, row) => total + (typeof row[field] === 'number' ? (row[field] as number) : 0),
                      0
                    );
                  } else if (typeof sumExpr === 'number') {
                    acc[outKey] = items.length * sumExpr;
                  }
                }
              }
              items = items.length > 0 ? [acc] : [];
            }
          }
          return makeCursor(items);
        },
        async insertOne(doc: Doc) {
          const store = getStore(name);
          const candidate = clone(doc);
          checkUniqueConstraints(name, store, candidate, getRules(name));
          store.push(candidate);
          return { insertedId: candidate._id };
        },
        async updateOne(filter: Doc, update: Doc, options?: { upsert?: boolean }) {
          const store = getStore(name);
          const idx = store.findIndex((d) => matchesFilter(d, filter));
          if (idx === -1) {
            if (!options?.upsert) {
              return { matchedCount: 0, modifiedCount: 0 };
            }
            const nextDoc: Doc = { ...clone(filter) };
            if (update.$setOnInsert && typeof update.$setOnInsert === 'object') {
              Object.assign(nextDoc, clone(update.$setOnInsert as Doc));
            }
            if (update.$set && typeof update.$set === 'object') {
              Object.assign(nextDoc, clone(update.$set as Doc));
            }
            checkUniqueConstraints(name, store, nextDoc, getRules(name));
            store.push(nextDoc);
            return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
          }

          const current = clone(store[idx]);
          if (update.$set && typeof update.$set === 'object') {
            Object.assign(current, clone(update.$set as Doc));
          }
          if (update.$inc && typeof update.$inc === 'object') {
            for (const [k, delta] of Object.entries(update.$inc as Record<string, number>)) {
              const prev = typeof current[k] === 'number' ? (current[k] as number) : 0;
              current[k] = prev + delta;
            }
          }
          checkUniqueConstraints(name, store, current, getRules(name), store[idx]._id);
          store[idx] = current;
          return { matchedCount: 1, modifiedCount: 1 };
        },
        async deleteOne(filter: Doc) {
          const store = getStore(name);
          const idx = store.findIndex((d) => matchesFilter(d, filter));
          if (idx === -1) return { deletedCount: 0 };
          store.splice(idx, 1);
          return { deletedCount: 1 };
        },
      };
    },
  } as unknown as Db;

  return {
    client: {} as MongoClient,
    db: fakeDb,
    async runInTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
      const execute = async (): Promise<T> => {
        const snapshot = new Map<string, Doc[]>();
        for (const [k, v] of collections.entries()) {
          snapshot.set(k, v.map((d) => clone(d)));
        }
        try {
          return await fn({} as ClientSession);
        } catch (err) {
          // Roll back entire DB snapshot on transaction failure.
          collections = snapshot;
          throw err;
        }
      };

      const run = txQueue.then(execute, execute);
      txQueue = run.catch(() => undefined);
      return run;
    },
    async close(): Promise<void> {
      collections.clear();
    },
  };
}
