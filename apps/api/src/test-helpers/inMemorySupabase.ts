import type { SupabaseClient } from '@supabase/supabase-js';

type Row = Record<string, unknown>;

interface TableStore {
  nextId: number;
  rows: Row[];
}

export class InMemorySupabaseDatabase {
  tables: Record<string, TableStore> = {
    projects: { nextId: 1, rows: [] },
    parts: { nextId: 1, rows: [] },
    sheets: { nextId: 1, rows: [] },
    bom_items: { nextId: 1, rows: [] },
    bend_radius_presets: { nextId: 1, rows: [] },
    material_catalog: { nextId: 1, rows: [] },
    part_templates: { nextId: 1, rows: [] },
    app_settings: { nextId: 1, rows: [] },
  };

  failNextOnTable: { table: string; error: { code?: string; message: string; status?: number } } | null =
    null;
}

function clone<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

function makeQueryBuilder(db: InMemorySupabaseDatabase, table: string) {
  let op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  let payload: unknown = null;
  let onConflict = 'id';
  let selectOpts: { count?: 'exact'; head?: boolean } | undefined;
  let returnSelection = false;
  const filters: { col: string; val: unknown }[] = [];
  let orderSpec: { col: string; ascending: boolean } | null = null;
  let limitCount: number | null = null;
  let cardinality: 'many' | 'single' | 'maybeSingle' = 'many';

  const execute = async (): Promise<{
    data: unknown;
    error: { code?: string; message: string; status?: number } | null;
    count?: number;
  }> => {
    if (db.failNextOnTable && db.failNextOnTable.table === table) {
      const err = db.failNextOnTable.error;
      db.failNextOnTable = null;
      return { data: null, error: err };
    }

    const store = db.tables[table];
    if (!store) {
      return {
        data: null,
        error: { code: '42P01', message: `relation "public.${table}" does not exist` },
      };
    }

    const matches = (row: Row) => filters.every((f) => row[f.col] === f.val);

    if (op === 'select') {
      let rows = store.rows.filter(matches).map((r) => clone(r));
      if (orderSpec) {
        const { col, ascending } = orderSpec;
        rows.sort((a, b) => {
          const av = a[col];
          const bv = b[col];
          if (av === bv) return 0;
          if (typeof av === 'number' && typeof bv === 'number') {
            return ascending ? av - bv : bv - av;
          }
          return ascending
            ? String(av).localeCompare(String(bv))
            : String(bv).localeCompare(String(av));
        });
      }
      const totalCount = rows.length;
      if (limitCount !== null) {
        rows = rows.slice(0, limitCount);
      }
      if (selectOpts?.head) {
        return { data: null, error: null, count: totalCount };
      }
      if (cardinality === 'single') {
        if (rows.length !== 1) {
          return { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } };
        }
        return { data: rows[0], error: null, count: totalCount };
      }
      if (cardinality === 'maybeSingle') {
        if (rows.length > 1) {
          return { data: null, error: { code: 'PGRST116', message: 'Multiple rows returned' } };
        }
        return { data: rows[0] ?? null, error: null, count: totalCount };
      }
      return { data: rows, error: null, count: totalCount };
    }

    if (op === 'insert' || op === 'upsert') {
      const items = (Array.isArray(payload) ? payload : [payload]) as Row[];
      const inserted: Row[] = [];
      for (const rawItem of items) {
        const item = clone(rawItem);

        // Enforce FKs
        if (table === 'parts' || table === 'sheets' || table === 'bom_items') {
          const pid = Number(item.project_id);
          if (!db.tables.projects.rows.some((p) => Number(p.id) === pid)) {
            return { data: null, error: { code: '23503', message: 'insert or update violates foreign key constraint' } };
          }
        }
        if (table === 'bom_items' && item.part_id !== null && item.part_id !== undefined) {
          const partId = Number(item.part_id);
          if (!db.tables.parts.rows.some((p) => Number(p.id) === partId)) {
            return { data: null, error: { code: '23503', message: 'insert or update violates foreign key constraint on part_id' } };
          }
        }

        // Enforce check constraints
        if (table === 'bend_radius_presets' && !(Number(item.radius_mm) > 0)) {
          return { data: null, error: { code: '23514', message: 'check constraint radius_mm > 0 violated' } };
        }

        if (op === 'upsert') {
          const conflictIdx = store.rows.findIndex((r) => r[onConflict] === item[onConflict]);
          if (conflictIdx >= 0) {
            store.rows[conflictIdx] = { ...store.rows[conflictIdx], ...item };
            inserted.push(clone(store.rows[conflictIdx]));
            continue;
          }
        }

        // Enforce unique constraints
        if (table === 'bend_radius_presets' || table === 'part_templates') {
          if (store.rows.some((r) => r.name === item.name)) {
            return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
          }
        }
        if (table === 'material_catalog') {
          if (store.rows.some((r) => r.code === item.code)) {
            return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
          }
        }

        if (table !== 'app_settings') {
          if (item.id === undefined || item.id === null) {
            item.id = store.nextId++;
          } else {
            store.nextId = Math.max(store.nextId, Number(item.id) + 1);
          }
        }

        store.rows.push(item);
        inserted.push(clone(item));
      }

      if (!returnSelection) return { data: null, error: null };
      if (cardinality === 'single') return { data: inserted[0], error: null };
      if (cardinality === 'maybeSingle') return { data: inserted[0] ?? null, error: null };
      return { data: inserted, error: null };
    }

    if (op === 'update') {
      const patch = clone(payload as Row);
      const updated: Row[] = [];
      for (let i = 0; i < store.rows.length; i++) {
        if (matches(store.rows[i])) {
          store.rows[i] = { ...store.rows[i], ...patch };
          updated.push(clone(store.rows[i]));
        }
      }
      if (!returnSelection) return { data: null, error: null };
      if (cardinality === 'maybeSingle') return { data: updated[0] ?? null, error: null };
      if (cardinality === 'single') {
        if (updated.length !== 1) return { data: null, error: { code: 'PGRST116', message: 'No rows updated' } };
        return { data: updated[0], error: null };
      }
      return { data: updated, error: null };
    }

    // delete
    const deleted: Row[] = [];
    store.rows = store.rows.filter((r) => {
      if (matches(r)) {
        deleted.push(clone(r));
        return false;
      }
      return true;
    });

    // Cascade deletes & set null
    if (table === 'projects' && deleted.length > 0) {
      const deletedIds = new Set(deleted.map((d) => Number(d.id)));
      db.tables.parts.rows = db.tables.parts.rows.filter((p) => !deletedIds.has(Number(p.project_id)));
      db.tables.sheets.rows = db.tables.sheets.rows.filter((s) => !deletedIds.has(Number(s.project_id)));
      db.tables.bom_items.rows = db.tables.bom_items.rows.filter((b) => !deletedIds.has(Number(b.project_id)));
    }
    if (table === 'parts' && deleted.length > 0) {
      const deletedPartIds = new Set(deleted.map((d) => Number(d.id)));
      for (const b of db.tables.bom_items.rows) {
        if (b.part_id !== null && deletedPartIds.has(Number(b.part_id))) {
          b.part_id = null;
        }
      }
    }

    if (!returnSelection) return { data: null, error: null };
    return { data: deleted, error: null };
  };

  const builder: Record<string, unknown> = {
    select(_cols?: string, opts?: { count?: 'exact'; head?: boolean }) {
      selectOpts = opts;
      returnSelection = true;
      return builder;
    },
    insert(rows: unknown) {
      op = 'insert';
      payload = rows;
      return builder;
    },
    upsert(rows: unknown, opts?: { onConflict?: string }) {
      op = 'upsert';
      payload = rows;
      onConflict = opts?.onConflict ?? 'id';
      return builder;
    },
    update(patch: unknown) {
      op = 'update';
      payload = patch;
      return builder;
    },
    delete() {
      op = 'delete';
      return builder;
    },
    eq(col: string, val: unknown) {
      filters.push({ col, val });
      return builder;
    },
    order(col: string, opts?: { ascending?: boolean }) {
      orderSpec = { col, ascending: opts?.ascending !== false };
      return builder;
    },
    limit(n: number) {
      limitCount = n;
      return builder;
    },
    single() {
      cardinality = 'single';
      return execute();
    },
    maybeSingle() {
      cardinality = 'maybeSingle';
      return execute();
    },
    then<TResult1 = unknown, TResult2 = never>(
      onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ) {
      return execute().then(onfulfilled, onrejected);
    },
  };

  return builder;
}

export function createInMemorySupabaseClient(
  db: InMemorySupabaseDatabase = new InMemorySupabaseDatabase(),
): { client: SupabaseClient; db: InMemorySupabaseDatabase } {
  const client = {
    from(table: string) {
      return makeQueryBuilder(db, table);
    },
  } as unknown as SupabaseClient;

  return { client, db };
}
