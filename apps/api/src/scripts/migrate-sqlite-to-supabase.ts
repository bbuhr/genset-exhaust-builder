import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseAdminClient, getSupabaseConfigStatus } from '../database/supabase.ts';
import { sanitizeTechnicalMessage } from '../database/errors.ts';

export const MIGRATION_TABLES = [
  'app_settings',
  'bend_radius_presets',
  'material_catalog',
  'part_templates',
  'projects',
  'parts',
  'sheets',
  'bom_items',
] as const;

export type MigrationTableName = (typeof MIGRATION_TABLES)[number];

export interface MigrationSummaryRow {
  table: string;
  sqliteCount: number;
  supabaseCount: number | null;
  diff: number | null;
  idsMatch: string;
  orphans: number | null;
  jsonbMatch: string;
  numericMatch: string;
  datesMatch: string;
  maxIdSqlite: number | string | null;
  maxIdSupabase: number | string | null;
  status: string;
}

export interface SqliteSnapshot {
  sqlitePath: string;
  sha256: string;
  appSettings: { key: string; value_json: unknown }[];
  bendRadiusPresets: {
    id: number;
    name: string;
    nominal_diameter_label: string;
    radius_mm: number;
    notes: string;
  }[];
  materialCatalog: {
    id: number;
    code: string;
    description: string;
    unit: string;
    default_notes: string;
  }[];
  partTemplates: {
    id: number;
    name: string;
    category: string;
    description: string;
    parameters_json: unknown;
  }[];
  projects: {
    id: number;
    code: string;
    name: string;
    client: string;
    description: string;
    status: string;
    created_at: string;
    updated_at: string;
  }[];
  parts: {
    id: number;
    project_id: number;
    part_number: string;
    name: string;
    category: string;
    quantity: number;
    parameters_json: unknown;
    dimension_offsets_json: unknown;
    geometry_summary_json: unknown;
    notes: string;
    created_at: string;
    updated_at: string;
  }[];
  sheets: {
    id: number;
    project_id: number;
    name: string;
    format: string;
    orientation: string;
    part_ids_json: unknown;
    include_bom: boolean;
    title_block_json: unknown;
    created_at: string;
    updated_at: string;
  }[];
  bomItems: {
    id: number;
    project_id: number;
    part_id: number | null;
    code: string;
    description: string;
    quantity: number;
    unit: string;
    notes: string;
  }[];
}

export interface DestinationPrecheck {
  counts: Record<MigrationTableName, number>;
  total: number;
  nonEmptyTables: MigrationTableName[];
}

export interface MigrationExecutionReport {
  sqlitePath: string;
  sha256: string;
  precheck: DestinationPrecheck;
  completedTables: MigrationTableName[];
  sequenceSyncOk: boolean;
  summary: MigrationSummaryRow[];
  totalSqlite: number;
  totalSupabase: number;
  allValid: boolean;
}

function parseArgs(argv: string[]) {
  let sourceArg: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg.startsWith('--source=')) {
      sourceArg = arg.slice('--source='.length).trim();
    } else if (arg === '--source' && argv[i + 1]) {
      sourceArg = argv[i + 1].trim();
      i += 1;
    }
  }
  return {
    dryRun: argv.includes('--dry-run'),
    useBackup: argv.includes('--backup'),
    auditOnly: argv.includes('--audit-only'),
    sourceArg,
  };
}

export function resolveSqlitePath(options?: { source?: string; useBackup?: boolean }): string {
  const explicit = (options?.source ?? '').trim();
  if (explicit) {
    return path.resolve(explicit);
  }
  const configured = (process.env.SQLITE_DB_PATH ?? '').trim();
  if (configured) {
    return path.resolve(configured);
  }
  const targetFilename = options?.useBackup ? 'escapecad.backup.db' : 'escapecad.db';
  const cwdCandidate = path.resolve(process.cwd(), targetFilename);
  if (fs.existsSync(cwdCandidate)) return cwdCandidate;
  return path.resolve(import.meta.dirname, `../../../../${targetFilename}`);
}

function safeJsonParse(raw: unknown, context: string): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`Falha ao converter JSON em ${context}`);
  }
}

function deepEqualJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, idx) => deepEqualJson(item, b[idx]));
  }
  if (Array.isArray(b)) return false;
  if (typeof a === 'object' && typeof b === 'object') {
    const objA = a as Record<string, unknown>;
    const objB = b as Record<string, unknown>;
    const keysA = Object.keys(objA).filter((k) => objA[k] !== undefined);
    const keysB = Object.keys(objB).filter((k) => objB[k] !== undefined);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) => Object.prototype.hasOwnProperty.call(objB, k) && deepEqualJson(objA[k], objB[k]));
  }
  return false;
}

function sameInstant(a: unknown, b: unknown): boolean {
  const ta = Date.parse(String(a ?? ''));
  const tb = Date.parse(String(b ?? ''));
  return Number.isFinite(ta) && Number.isFinite(tb) && ta === tb;
}

export function extractSqliteSnapshot(sqlitePath: string): SqliteSnapshot {
  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`Banco SQLite de origem não encontrado em: ${sqlitePath}`);
  }

  const fileBytes = fs.readFileSync(sqlitePath);
  const sha256 = crypto.createHash('sha256').update(fileBytes).digest('hex');

  const db = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[];
    if (integrity[0]?.integrity_check !== 'ok') {
      throw new Error('Falha na verificação PRAGMA integrity_check do banco SQLite.');
    }
    const fkIssues = db.prepare('PRAGMA foreign_key_check').all();
    if (fkIssues.length > 0) {
      throw new Error(`Foram encontradas ${fkIssues.length} violações de chave estrangeira no SQLite.`);
    }

    const orphanChecks = [
      Number((db.prepare('SELECT COUNT(*) AS c FROM parts WHERE project_id NOT IN (SELECT id FROM projects)').get() as { c: number }).c),
      Number((db.prepare('SELECT COUNT(*) AS c FROM sheets WHERE project_id NOT IN (SELECT id FROM projects)').get() as { c: number }).c),
      Number((db.prepare('SELECT COUNT(*) AS c FROM bom_items WHERE project_id NOT IN (SELECT id FROM projects)').get() as { c: number }).c),
      Number((db.prepare('SELECT COUNT(*) AS c FROM bom_items WHERE part_id IS NOT NULL AND part_id NOT IN (SELECT id FROM parts)').get() as { c: number }).c),
    ];
    if (orphanChecks.some((count) => count > 0)) {
      throw new Error('Foram encontrados registros órfãos no banco SQLite de origem.');
    }

    const appSettings = (
      db.prepare('SELECT key, value_json FROM app_settings').all() as {
        key: string;
        value_json: string;
      }[]
    ).map((r) => ({
      key: r.key,
      value_json: safeJsonParse(r.value_json, `app_settings(${r.key})`),
    }));

    const bendRadiusPresets = (
      db
        .prepare(
          'SELECT id, name, nominal_diameter_label, radius_mm, notes FROM bend_radius_presets ORDER BY id ASC',
        )
        .all() as {
        id: number;
        name: string;
        nominal_diameter_label: string;
        radius_mm: number;
        notes: string;
      }[]
    ).map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      nominal_diameter_label: String(r.nominal_diameter_label ?? ''),
      radius_mm: Number(r.radius_mm),
      notes: String(r.notes ?? ''),
    }));

    const materialCatalog = (
      db
        .prepare(
          'SELECT id, code, description, unit, default_notes FROM material_catalog ORDER BY id ASC',
        )
        .all() as {
        id: number;
        code: string;
        description: string;
        unit: string;
        default_notes: string;
      }[]
    ).map((r) => ({
      id: Number(r.id),
      code: String(r.code),
      description: String(r.description),
      unit: String(r.unit ?? 'UN'),
      default_notes: String(r.default_notes ?? ''),
    }));

    const partTemplates = (
      db
        .prepare(
          'SELECT id, name, category, description, parameters_json FROM part_templates ORDER BY id ASC',
        )
        .all() as {
        id: number;
        name: string;
        category: string;
        description: string;
        parameters_json: string;
      }[]
    ).map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      category: String(r.category),
      description: String(r.description ?? ''),
      parameters_json: safeJsonParse(r.parameters_json, `part_templates(${r.id}).parameters_json`),
    }));

    const projects = (
      db
        .prepare(
          'SELECT id, code, name, client, description, status, created_at, updated_at FROM projects ORDER BY id ASC',
        )
        .all() as {
        id: number;
        code: string;
        name: string;
        client: string;
        description: string;
        status: string;
        created_at: string;
        updated_at: string;
      }[]
    ).map((r) => ({
      id: Number(r.id),
      code: String(r.code),
      name: String(r.name),
      client: String(r.client ?? ''),
      description: String(r.description ?? ''),
      status: String(r.status ?? 'em_elaboracao'),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }));

    const parts = (
      db
        .prepare(
          'SELECT id, project_id, part_number, name, category, quantity, parameters_json, dimension_offsets_json, geometry_summary_json, notes, created_at, updated_at FROM parts ORDER BY id ASC',
        )
        .all() as {
        id: number;
        project_id: number;
        part_number: string;
        name: string;
        category: string;
        quantity: number;
        parameters_json: string;
        dimension_offsets_json: string;
        geometry_summary_json: string | null;
        notes: string;
        created_at: string;
        updated_at: string;
      }[]
    ).map((r) => ({
      id: Number(r.id),
      project_id: Number(r.project_id),
      part_number: String(r.part_number),
      name: String(r.name),
      category: String(r.category),
      quantity: Number(r.quantity),
      parameters_json: safeJsonParse(r.parameters_json, `parts(${r.id}).parameters_json`),
      dimension_offsets_json: safeJsonParse(
        r.dimension_offsets_json || '{}',
        `parts(${r.id}).dimension_offsets_json`,
      ),
      geometry_summary_json: r.geometry_summary_json
        ? safeJsonParse(r.geometry_summary_json, `parts(${r.id}).geometry_summary_json`)
        : null,
      notes: String(r.notes ?? ''),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }));

    const sheets = (
      db
        .prepare(
          'SELECT id, project_id, name, format, orientation, part_ids_json, include_bom, title_block_json, created_at, updated_at FROM sheets ORDER BY id ASC',
        )
        .all() as {
        id: number;
        project_id: number;
        name: string;
        format: string;
        orientation: string;
        part_ids_json: string;
        include_bom: number;
        title_block_json: string;
        created_at: string;
        updated_at: string;
      }[]
    ).map((r) => ({
      id: Number(r.id),
      project_id: Number(r.project_id),
      name: String(r.name),
      format: String(r.format),
      orientation: String(r.orientation),
      part_ids_json: safeJsonParse(r.part_ids_json || '[]', `sheets(${r.id}).part_ids_json`),
      include_bom: Boolean(r.include_bom),
      title_block_json: safeJsonParse(r.title_block_json, `sheets(${r.id}).title_block_json`),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    }));

    const bomItems = (
      db
        .prepare(
          'SELECT id, project_id, part_id, code, description, quantity, unit, notes FROM bom_items ORDER BY id ASC',
        )
        .all() as {
        id: number;
        project_id: number;
        part_id: number | null;
        code: string;
        description: string;
        quantity: number;
        unit: string;
        notes: string;
      }[]
    ).map((r) => ({
      id: Number(r.id),
      project_id: Number(r.project_id),
      part_id: r.part_id === null || r.part_id === undefined ? null : Number(r.part_id),
      code: String(r.code),
      description: String(r.description),
      quantity: Number(r.quantity),
      unit: String(r.unit ?? 'UN'),
      notes: String(r.notes ?? ''),
    }));

    return {
      sqlitePath,
      sha256,
      appSettings,
      bendRadiusPresets,
      materialCatalog,
      partTemplates,
      projects,
      parts,
      sheets,
      bomItems,
    };
  } finally {
    db.close();
  }
}

function buildSteps(snapshot: SqliteSnapshot): {
  table: MigrationTableName;
  pk: string;
  rows: Record<string, unknown>[];
  jsonCols: string[];
  numCols: string[];
  dateCols: string[];
}[] {
  return [
    {
      table: 'app_settings',
      pk: 'key',
      rows: snapshot.appSettings,
      jsonCols: ['value_json'],
      numCols: [],
      dateCols: [],
    },
    {
      table: 'bend_radius_presets',
      pk: 'id',
      rows: snapshot.bendRadiusPresets,
      jsonCols: [],
      numCols: ['radius_mm'],
      dateCols: [],
    },
    {
      table: 'material_catalog',
      pk: 'id',
      rows: snapshot.materialCatalog,
      jsonCols: [],
      numCols: [],
      dateCols: [],
    },
    {
      table: 'part_templates',
      pk: 'id',
      rows: snapshot.partTemplates,
      jsonCols: ['parameters_json'],
      numCols: [],
      dateCols: [],
    },
    {
      table: 'projects',
      pk: 'id',
      rows: snapshot.projects,
      jsonCols: [],
      numCols: [],
      dateCols: ['created_at', 'updated_at'],
    },
    {
      table: 'parts',
      pk: 'id',
      rows: snapshot.parts,
      jsonCols: ['parameters_json', 'dimension_offsets_json', 'geometry_summary_json'],
      numCols: ['quantity'],
      dateCols: ['created_at', 'updated_at'],
    },
    {
      table: 'sheets',
      pk: 'id',
      rows: snapshot.sheets,
      jsonCols: ['part_ids_json', 'title_block_json'],
      numCols: [],
      dateCols: ['created_at', 'updated_at'],
    },
    {
      table: 'bom_items',
      pk: 'id',
      rows: snapshot.bomItems,
      jsonCols: [],
      numCols: ['quantity'],
      dateCols: [],
    },
  ];
}

export async function getSupabaseTableCounts(
  supabase: SupabaseClient,
): Promise<DestinationPrecheck> {
  const counts = {} as Record<MigrationTableName, number>;
  const nonEmptyTables: MigrationTableName[] = [];
  let total = 0;

  for (const table of MIGRATION_TABLES) {
    const { count, error } = await supabase
      .from(table)
      .select('*', { count: 'exact', head: true });
    if (error) {
      throw new Error(
        `Falha ao consultar contagem prévia da tabela ${table}: ${sanitizeTechnicalMessage(error.message)}`,
      );
    }
    const n = Number(count ?? 0);
    counts[table] = n;
    total += n;
    if (n > 0) {
      nonEmptyTables.push(table);
    }
  }

  return { counts, total, nonEmptyTables };
}

export async function auditSupabaseAgainstSnapshot(
  supabase: SupabaseClient,
  snapshot: SqliteSnapshot,
): Promise<{
  summary: MigrationSummaryRow[];
  totalSqlite: number;
  totalSupabase: number;
  allValid: boolean;
}> {
  const steps = buildSteps(snapshot);
  const destRowsByTable = new Map<MigrationTableName, Record<string, unknown>[]>();

  for (const step of steps) {
    const { data, error } = await supabase.from(step.table).select('*').order(step.pk, { ascending: true });
    if (error) {
      throw new Error(
        `Falha ao auditar tabela ${step.table}: ${sanitizeTechnicalMessage(error.message)}`,
      );
    }
    destRowsByTable.set(step.table, (data ?? []) as unknown as Record<string, unknown>[]);
  }

  const destProjectIds = new Set(
    (destRowsByTable.get('projects') ?? []).map((r) => Number(r.id)),
  );
  const destPartIds = new Set(
    (destRowsByTable.get('parts') ?? []).map((r) => Number(r.id)),
  );

  const summary: MigrationSummaryRow[] = [];
  let allValid = true;
  let totalSqlite = 0;
  let totalSupabase = 0;

  for (const step of steps) {
    const destRows = destRowsByTable.get(step.table) ?? [];
    totalSqlite += step.rows.length;
    totalSupabase += destRows.length;

    const destByKey = new Map<string, Record<string, unknown>>(
      destRows.map((r) => [String(r[step.pk]), r]),
    );
    const srcKeys = new Set(step.rows.map((r) => String(r[step.pk])));
    const exactKeyMatch =
      destByKey.size === srcKeys.size &&
      step.rows.every((r) => destByKey.has(String(r[step.pk])));

    let orphans = 0;
    if (step.table === 'parts' || step.table === 'sheets') {
      orphans = destRows.filter((r) => !destProjectIds.has(Number(r.project_id))).length;
    } else if (step.table === 'bom_items') {
      orphans = destRows.filter(
        (r) =>
          !destProjectIds.has(Number(r.project_id)) ||
          (r.part_id !== null && r.part_id !== undefined && !destPartIds.has(Number(r.part_id))),
      ).length;
    }

    const jsonbOk =
      step.jsonCols.length === 0 ||
      step.rows.every((srcRow) => {
        const destRow = destByKey.get(String(srcRow[step.pk]));
        if (!destRow) return false;
        return step.jsonCols.every((col) => deepEqualJson(srcRow[col], destRow[col]));
      });

    const numericOk =
      step.numCols.length === 0 ||
      step.rows.every((srcRow) => {
        const destRow = destByKey.get(String(srcRow[step.pk]));
        if (!destRow) return false;
        return step.numCols.every((col) => Number(srcRow[col]) === Number(destRow[col]));
      });

    const datesOk =
      step.dateCols.length === 0 ||
      step.rows.every((srcRow) => {
        const destRow = destByKey.get(String(srcRow[step.pk]));
        if (!destRow) return false;
        return step.dateCols.every((col) => sameInstant(srcRow[col], destRow[col]));
      });

    const includeBomOk =
      step.table !== 'sheets' ||
      step.rows.every((srcRow) => {
        const destRow = destByKey.get(String(srcRow[step.pk]));
        return destRow ? Boolean(srcRow.include_bom) === Boolean(destRow.include_bom) : false;
      });

    const maxIdSqlite =
      step.pk === 'id' && step.rows.length > 0
        ? Math.max(...step.rows.map((r) => Number(r.id)))
        : step.rows[0]?.[step.pk] !== undefined
          ? String(step.rows[0][step.pk])
          : null;

    const maxIdSupabase =
      step.pk === 'id' && destRows.length > 0
        ? Math.max(...destRows.map((r) => Number(r.id)))
        : destRows[0]?.[step.pk] !== undefined
          ? String(destRows[0][step.pk])
          : null;

    const diff = destRows.length - step.rows.length;
    const valid =
      diff === 0 &&
      exactKeyMatch &&
      orphans === 0 &&
      jsonbOk &&
      numericOk &&
      datesOk &&
      includeBomOk;

    if (!valid) allValid = false;

    summary.push({
      table: step.table,
      sqliteCount: step.rows.length,
      supabaseCount: destRows.length,
      diff,
      idsMatch: exactKeyMatch ? 'SIM' : 'NÃO',
      orphans,
      jsonbMatch: step.jsonCols.length === 0 ? 'N/A' : jsonbOk ? 'SIM' : 'NÃO',
      numericMatch: step.numCols.length === 0 ? 'N/A' : numericOk ? 'SIM' : 'NÃO',
      datesMatch: step.dateCols.length === 0 ? 'N/A' : datesOk ? 'SIM' : 'NÃO',
      maxIdSqlite,
      maxIdSupabase,
      status: valid ? 'APROVADO' : 'DIVERGENTE',
    });
  }

  return { summary, totalSqlite, totalSupabase, allValid };
}

export async function runSqliteToSupabaseMigration(options: {
  sqlitePath: string;
  supabase: SupabaseClient;
}): Promise<MigrationExecutionReport> {
  const snapshot = extractSqliteSnapshot(options.sqlitePath);
  const precheck = await getSupabaseTableCounts(options.supabase);

  if (precheck.nonEmptyTables.length > 0) {
    throw new Error(
      `Migração abortada: tabelas já possuem registros no Supabase (${precheck.nonEmptyTables
        .map((t) => `${t}=${precheck.counts[t]}`)
        .join(', ')}).`,
    );
  }

  const steps = buildSteps(snapshot);
  const completedTables: MigrationTableName[] = [];

  for (const step of steps) {
    if (step.rows.length === 0) {
      completedTables.push(step.table);
      continue;
    }
    const { error } = await options.supabase.from(step.table).insert(step.rows);
    if (error) {
      throw new Error(
        `Falha ao inserir tabela ${step.table} (concluídas antes da falha: ${
          completedTables.length > 0 ? completedTables.join(', ') : 'nenhuma'
        }): ${sanitizeTechnicalMessage(error.message)}`,
      );
    }
    completedTables.push(step.table);
  }

  const { error: seqErr } = await options.supabase.rpc('sync_identity_sequences');
  if (seqErr) {
    throw new Error(
      `Falha ao sincronizar sequências identity (inserções concluídas: ${completedTables.join(
        ', ',
      )}): ${sanitizeTechnicalMessage(seqErr.message)}`,
    );
  }

  const audit = await auditSupabaseAgainstSnapshot(options.supabase, snapshot);
  return {
    sqlitePath: snapshot.sqlitePath,
    sha256: snapshot.sha256,
    precheck,
    completedTables,
    sequenceSyncOk: true,
    summary: audit.summary,
    totalSqlite: audit.totalSqlite,
    totalSupabase: audit.totalSupabase,
    allValid: audit.allValid,
  };
}

async function runCli() {
  const { dryRun, useBackup, auditOnly, sourceArg } = parseArgs(process.argv.slice(2));
  const sqlitePath = resolveSqlitePath({ source: sourceArg, useBackup });
  console.log(`[Migrate] Origem SQLite (somente leitura): ${sqlitePath}`);

  const snapshot = extractSqliteSnapshot(sqlitePath);
  console.log(`[Migrate] SHA-256 origem: ${snapshot.sha256}`);

  if (dryRun) {
    const steps = buildSteps(snapshot);
    console.log('[Migrate] Modo --dry-run concluído. Integridade e conversões validadas:');
    console.table(
      steps.map((s) => ({
        table: s.table,
        sqliteCount: s.rows.length,
        supabaseCount: null,
        diff: null,
        idsMatch: 'DRY_RUN',
        orphans: 0,
        status: 'DRY_RUN_VALID',
      })),
    );
    return;
  }

  const config = getSupabaseConfigStatus();
  if (!config.configured) {
    throw new Error(
      `Variáveis de ambiente ausentes para migração: ${config.missingVars.join(', ')}`,
    );
  }

  const supabase = createSupabaseAdminClient(
    process.env.SUPABASE_URL!.trim(),
    process.env.SUPABASE_SERVICE_ROLE_KEY!.trim(),
  );

  if (auditOnly) {
    const precheck = await getSupabaseTableCounts(supabase);
    console.log('[Migrate] Contagens atuais no Supabase:', precheck.counts);
    const audit = await auditSupabaseAgainstSnapshot(supabase, snapshot);
    console.table(audit.summary);
    return;
  }

  const report = await runSqliteToSupabaseMigration({ sqlitePath, supabase });
  console.table(report.summary);
  if (!report.allValid) {
    throw new Error('Divergência ou inconsistência referencial detectada após migração.');
  }
  console.log('[Migrate] Migração concluída e validada integralmente.');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runCli().catch((err) => {
    console.error('[Migrate Error]', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
