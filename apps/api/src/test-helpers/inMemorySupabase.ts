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

export interface InMemoryRlsOptions {
  /**
   * Quando definido, simula as políticas RLS da Migration 005 para o usuário autenticado.
   * `null` representa usuário sem privilégios / anônimo; `string` representa `auth.uid()`.
   */
  rlsUserId?: string | null;
}

function clone<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

function isOwnedProject(db: InMemorySupabaseDatabase, projectId: unknown, rlsUserId: string | null): boolean {
  if (!rlsUserId) return false;
  const pid = Number(projectId);
  return db.tables.projects.rows.some(
    (p) => Number(p.id) === pid && p.user_id !== null && p.user_id !== undefined && p.user_id === rlsUserId,
  );
}

function canSelectWithRls(
  db: InMemorySupabaseDatabase,
  table: string,
  row: Row,
  rlsUserId: string | null,
): boolean {
  if (!rlsUserId) return false;
  if (table === 'projects' || table === 'app_settings') {
    return row.user_id !== null && row.user_id !== undefined && row.user_id === rlsUserId;
  }
  if (table === 'parts' || table === 'sheets' || table === 'bom_items') {
    return isOwnedProject(db, row.project_id, rlsUserId);
  }
  if (table === 'bend_radius_presets' || table === 'material_catalog' || table === 'part_templates') {
    return row.user_id === null || row.user_id === undefined || row.user_id === rlsUserId;
  }
  return false;
}

function canMutateExistingWithRls(
  db: InMemorySupabaseDatabase,
  table: string,
  row: Row,
  rlsUserId: string | null,
): boolean {
  if (!rlsUserId) return false;
  if (
    table === 'projects' ||
    table === 'app_settings' ||
    table === 'bend_radius_presets' ||
    table === 'material_catalog' ||
    table === 'part_templates'
  ) {
    return row.user_id !== null && row.user_id !== undefined && row.user_id === rlsUserId;
  }
  if (table === 'parts' || table === 'sheets' || table === 'bom_items') {
    return isOwnedProject(db, row.project_id, rlsUserId);
  }
  return false;
}

function validateInsertWithRls(
  db: InMemorySupabaseDatabase,
  table: string,
  item: Row,
  rlsUserId: string | null,
): { code: string; message: string } | null {
  if (!rlsUserId) {
    return { code: '42501', message: 'new row violates row-level security policy' };
  }
  if (
    table === 'projects' ||
    table === 'app_settings' ||
    table === 'bend_radius_presets' ||
    table === 'material_catalog' ||
    table === 'part_templates'
  ) {
    if (item.user_id === null || item.user_id === undefined || item.user_id !== rlsUserId) {
      return { code: '42501', message: `new row violates row-level security policy for table "${table}"` };
    }
  }
  if (table === 'parts' || table === 'sheets' || table === 'bom_items') {
    if (!isOwnedProject(db, item.project_id, rlsUserId)) {
      return { code: '42501', message: `new row violates row-level security policy for table "${table}"` };
    }
  }
  if (table === 'sheets') {
    const partIds = item.part_ids_json;
    if (!Array.isArray(partIds)) {
      return { code: '23514', message: 'sheets.part_ids_json must be an array' };
    }
    for (const rawId of partIds) {
      if (typeof rawId !== 'number' || !Number.isInteger(rawId) || rawId < 1) {
        return { code: '42501', message: 'new row violates row-level security policy for table "sheets"' };
      }
      const partBelongsToOwnedProject = db.tables.parts.rows.some(
        (pt) =>
          Number(pt.id) === rawId &&
          Number(pt.project_id) === Number(item.project_id) &&
          isOwnedProject(db, pt.project_id, rlsUserId),
      );
      if (!partBelongsToOwnedProject) {
        return { code: '42501', message: 'new row violates row-level security policy for table "sheets"' };
      }
    }
  }
  if (table === 'bom_items' && item.part_id !== null && item.part_id !== undefined) {
    const partBelongsToOwnedProject = db.tables.parts.rows.some(
      (pt) =>
        Number(pt.id) === Number(item.part_id) &&
        Number(pt.project_id) === Number(item.project_id) &&
        isOwnedProject(db, pt.project_id, rlsUserId),
    );
    if (!partBelongsToOwnedProject) {
      return { code: '42501', message: 'new row violates row-level security policy for table "bom_items"' };
    }
  }
  return null;
}

function makeQueryBuilder(
  db: InMemorySupabaseDatabase,
  table: string,
  rlsOptions?: InMemoryRlsOptions,
) {
  let op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  let payload: unknown = null;
  let onConflict = 'id';
  let selectOpts: { count?: 'exact'; head?: boolean } | undefined;
  let returnSelection = false;
  const filters: ({ kind: 'eq'; col: string; val: unknown } | { kind: 'in'; col: string; vals: unknown[] })[] =
    [];
  let orderSpec: { col: string; ascending: boolean } | null = null;
  let limitCount: number | null = null;
  let cardinality: 'many' | 'single' | 'maybeSingle' = 'many';
  const rlsActive = rlsOptions?.rlsUserId !== undefined;
  const rlsUserId = rlsOptions?.rlsUserId ?? null;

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

    const matchesFilters = (row: Row) =>
      filters.every((f) => {
        if (f.kind === 'eq') return row[f.col] === f.val;
        return f.vals.includes(row[f.col]);
      });

    if (op === 'select') {
      let rows = store.rows
        .filter((r) => matchesFilters(r) && (!rlsActive || canSelectWithRls(db, table, r, rlsUserId)))
        .map((r) => clone(r));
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
          return {
            data: null,
            error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' },
          };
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
      const conflictCols = onConflict
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);

      for (const rawItem of items) {
        const item = clone(rawItem);

        if (rlsActive) {
          const rlsErr = validateInsertWithRls(db, table, item, rlsUserId);
          if (rlsErr) {
            return { data: null, error: rlsErr };
          }
        }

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
            return {
              data: null,
              error: { code: '23503', message: 'insert or update violates foreign key constraint on part_id' },
            };
          }
        }

        // Enforce check constraints
        if (table === 'bend_radius_presets' && !(Number(item.radius_mm) > 0)) {
          return { data: null, error: { code: '23514', message: 'check constraint radius_mm > 0 violated' } };
        }

        if (op === 'upsert') {
          const conflictIdx = store.rows.findIndex((r) =>
            conflictCols.every((c) => (r[c] ?? null) === (item[c] ?? null)),
          );
          if (conflictIdx >= 0) {
            const existingRow = store.rows[conflictIdx];
            if (rlsActive && !canMutateExistingWithRls(db, table, existingRow, rlsUserId)) {
              return { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } };
            }
            store.rows[conflictIdx] = { ...existingRow, ...item };
            inserted.push(clone(store.rows[conflictIdx]));
            continue;
          }
        }

        // Enforce scoped unique constraints (Migration 005)
        if (table === 'bend_radius_presets' || table === 'part_templates') {
          const itemOwner = item.user_id ?? null;
          if (store.rows.some((r) => (r.user_id ?? null) === itemOwner && r.name === item.name)) {
            return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
          }
        }
        if (table === 'material_catalog') {
          const itemOwner = item.user_id ?? null;
          if (store.rows.some((r) => (r.user_id ?? null) === itemOwner && r.code === item.code)) {
            return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
          }
        }
        if (table === 'app_settings') {
          const itemOwner = item.user_id ?? null;
          if (store.rows.some((r) => (r.user_id ?? null) === itemOwner && r.key === item.key)) {
            return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
          }
        }

        if (item.id === undefined || item.id === null) {
          item.id = store.nextId++;
        } else {
          store.nextId = Math.max(store.nextId, Number(item.id) + 1);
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
        const current = store.rows[i];
        if (matchesFilters(current) && (!rlsActive || canMutateExistingWithRls(db, table, current, rlsUserId))) {
          const nextRow = { ...current, ...patch };
          if (rlsActive) {
            const rlsErr = validateInsertWithRls(db, table, nextRow, rlsUserId);
            if (rlsErr) {
              return { data: null, error: rlsErr };
            }
          }
          store.rows[i] = nextRow;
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
      if (matchesFilters(r) && (!rlsActive || canMutateExistingWithRls(db, table, r, rlsUserId))) {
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
      for (const s of db.tables.sheets.rows) {
        if (Array.isArray(s.part_ids_json)) {
          s.part_ids_json = s.part_ids_json.filter((pid) => !deletedPartIds.has(Number(pid)));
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
      filters.push({ kind: 'eq', col, val });
      return builder;
    },
    in(col: string, vals: unknown[]) {
      filters.push({ kind: 'in', col, vals });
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
  rlsOptions?: InMemoryRlsOptions,
): { client: SupabaseClient; db: InMemorySupabaseDatabase } {
  const client = {
    from(table: string) {
      return makeQueryBuilder(db, table, rlsOptions);
    },
  } as unknown as SupabaseClient;

  return { client, db };
}
