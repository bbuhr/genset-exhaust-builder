import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { calculatePartGeometry } from '@genset/cad-core';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type BendRadiusPreset,
  type BomItem,
  type MaterialCatalogItem,
  type PartParameters,
  type PartRecord,
  type PartTemplateItem,
  type ProjectRecord,
  type SheetRecord,
  type TitleBlockData,
} from '@genset/contracts';

const isServerlessRuntime = Boolean(
  process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.LAMBDA_TASK_ROOT,
);
const DB_PATH =
  process.env.SQLITE_DB_PATH ||
  (isServerlessRuntime ? '/tmp/escapecad.db' : path.resolve(process.cwd(), 'escapecad.db'));

export const db = new DatabaseSync(DB_PATH);

export function initDatabase(): void {
  db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      client TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'em_elaboracao',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS parts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      part_number TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      parameters_json TEXT NOT NULL,
      dimension_offsets_json TEXT NOT NULL DEFAULT '{}',
      geometry_summary_json TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sheets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      format TEXT NOT NULL DEFAULT 'A3',
      orientation TEXT NOT NULL DEFAULT 'landscape',
      part_ids_json TEXT NOT NULL DEFAULT '[]',
      include_bom INTEGER NOT NULL DEFAULT 1,
      title_block_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bom_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      part_id INTEGER REFERENCES parts(id) ON DELETE SET NULL,
      code TEXT NOT NULL,
      description TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 1,
      unit TEXT NOT NULL DEFAULT 'UN',
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS bend_radius_presets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      nominal_diameter_label TEXT NOT NULL DEFAULT '',
      radius_mm REAL NOT NULL,
      notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS material_catalog (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      unit TEXT NOT NULL DEFAULT 'UN',
      default_notes TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS part_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      parameters_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL
    );
  `);

  seedInitialData();
}

function nowIso(): string {
  return new Date().toISOString();
}

function seedInitialData(): void {
  const settingsRow = db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get('app') as
    | { value_json: string }
    | undefined;
  if (!settingsRow) {
    db.prepare('INSERT INTO app_settings (key, value_json) VALUES (?, ?)').run(
      'app',
      JSON.stringify(DEFAULT_APP_SETTINGS),
    );
  }

  const matCount = (db.prepare('SELECT COUNT(*) as c FROM material_catalog').get() as { c: number }).c;
  if (matCount === 0) {
    const insertMat = db.prepare(
      'INSERT INTO material_catalog (code, description, unit, default_notes) VALUES (?, ?, ?, ?)',
    );
    insertMat.run('FIX-M12-01', 'Parafuso sextavado M12 x 40', 'UN', 'Referência prancha técnica (configurável)');
    insertMat.run('FIX-M12-02', 'Porca sextavada M12', 'UN', 'Referência prancha técnica (configurável)');
    insertMat.run('FIX-M12-03', 'Arruela lisa M12', 'UN', 'Referência prancha técnica (configurável)');
    insertMat.run('FIX-M12-04', 'Arruela de pressão M12', 'UN', 'Referência prancha técnica (configurável)');
    insertMat.run('VED-GR-01', 'Junta grafitada', 'UN', 'Vedação de flange para linha de escape');
  }

  const presetCount = (db.prepare('SELECT COUNT(*) as c FROM bend_radius_presets').get() as { c: number }).c;
  if (presetCount === 0) {
    const insertPreset = db.prepare(
      'INSERT INTO bend_radius_presets (name, nominal_diameter_label, radius_mm, notes) VALUES (?, ?, ?, ?)',
    );
    insertPreset.run('Raio Curto 95 mm (Editável)', '3" (referência editável)', 95, 'Compatível com cota de eixo 118 mm');
    insertPreset.run('Raio Médio 150 mm (Editável)', '4" (referência editável)', 150, 'Raio padrão editável pela engenharia');
    insertPreset.run('Raio Longo 200 mm (Editável)', '5" (referência editável)', 200, 'Raio longo editável pela engenharia');
  }

  const tplCount = (db.prepare('SELECT COUNT(*) as c FROM part_templates').get() as { c: number }).c;
  if (tplCount === 0) {
    const insertTpl = db.prepare(
      'INSERT INTO part_templates (name, category, description, parameters_json) VALUES (?, ?, ?, ?)',
    );
    insertTpl.run(
      'Tubo Reto Flangeado 3200 mm',
      'straight',
      'Referência Teste 2: tubo reto com flanges nas duas extremidades',
      JSON.stringify({
        category: 'straight',
        lengthMm: 3200,
        outerDiameterMm: null,
        startEnd: { endType: 'flange' },
        endEnd: { endType: 'flange' },
      }),
    );
    insertTpl.run(
      'Tubo com Curva 90° (2650 x 118 mm)',
      'bend',
      'Referência Teste 2: perna 118 mm + curva 90° + trecho reto 2650 mm',
      JSON.stringify({
        category: 'bend',
        outerDiameterMm: 76,
        entryLengthMm: 118,
        exitLengthMm: 2650,
        legDimensionMode: 'centerline_to_end',
        bendAngleDeg: 90,
        bendRadiusMm: 95,
        initialDirection: '-Z',
        bendDirection: '+X',
        startEnd: { endType: 'flange' },
        endEnd: { endType: 'flange' },
      }),
    );
    insertTpl.run(
      'Tubo com Corte Diagonal 800 mm',
      'diagonal_cut',
      'Referência Teste 2: flange à esquerda e corte diagonal de 45° na extremidade',
      JSON.stringify({
        category: 'diagonal_cut',
        lengthMm: 800,
        outerDiameterMm: null,
        cutEnd: 'end',
        diagonalCut: { angleDeg: 45, orientation: 'top', lengthReference: 'extreme_tip' },
        oppositeEnd: { endType: 'flange' },
      }),
    );
  }

  const projCount = (db.prepare('SELECT COUNT(*) as c FROM projects').get() as { c: number }).c;
  if (projCount === 0) {
    const ts = nowIso();
    const resProj = db
      .prepare(
        'INSERT INTO projects (code, name, client, description, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        'REF-TESTE-02',
        'Conjunto de Escapamento — Referência Teste 2',
        'Projeto Modelo Editável',
        'Projeto inicial reproduzindo os casos de referência do documento Teste 2 (valores totalmente editáveis).',
        'em_elaboracao',
        ts,
        ts,
      );
    const projectId = Number(resProj.lastInsertRowid);

    const seedParts: { partNumber: string; name: string; qty: number; params: PartParameters; notes: string }[] = [
      {
        partNumber: 'PC-01',
        name: 'Conjunto Principal 3000 / 118 mm',
        qty: 1,
        params: {
          category: 'composite',
          outerDiameterMm: 76,
          inputMode: 'centerline_legs',
          initialDirection: '-Z',
          legs: [
            { direction: '-Z', lengthMm: 118, bendRadiusToNextMm: 95 },
            { direction: '+X', lengthMm: 3000, bendRadiusToNextMm: 95 },
            { direction: '-Y', lengthMm: 118 },
          ],
          steps: [],
          startEnd: {
            endType: 'flange',
            flange: {
              thicknessMm: 12,
              outerDiameterMm: 150,
              boltCount: 4,
              boltHoleDiameterMm: 14,
              boltCircleDiameterMm: 118,
              boltAngleOffsetDeg: 0,
            },
          },
          endEnd: {
            endType: 'flange',
            flange: {
              thicknessMm: 12,
              outerDiameterMm: 150,
              boltCount: 4,
              boltHoleDiameterMm: 14,
              boltCircleDiameterMm: 118,
              boltAngleOffsetDeg: 0,
            },
          },
        },
        notes: 'Vistas frontal e superior em 1º diedro conforme referência.',
      },
      {
        partNumber: 'PC-02',
        name: 'Tubo Curva 90° — 2650 / 118 mm',
        qty: 1,
        params: {
          category: 'bend',
          outerDiameterMm: 76,
          entryLengthMm: 118,
          exitLengthMm: 2650,
          legDimensionMode: 'centerline_to_end',
          bendAngleDeg: 90,
          bendRadiusMm: 95,
          initialDirection: '-Z',
          bendDirection: '+X',
          startEnd: { endType: 'flange' },
          endEnd: { endType: 'flange' },
        },
        notes: 'Cotas do centro de eixo até a face dos flanges.',
      },
      {
        partNumber: 'PC-03',
        name: 'Tubo Reto Flangeado 3200 mm',
        qty: 1,
        params: {
          category: 'straight',
          lengthMm: 3200,
          outerDiameterMm: null,
          startEnd: { endType: 'flange' },
          endEnd: { endType: 'flange' },
        },
        notes: 'Representação genérica sem diâmetro obrigatório.',
      },
      {
        partNumber: 'PC-04',
        name: 'Tubo Reto Flangeado 2650 mm',
        qty: 1,
        params: {
          category: 'straight',
          lengthMm: 2650,
          outerDiameterMm: null,
          startEnd: { endType: 'flange' },
          endEnd: { endType: 'flange' },
        },
        notes: '',
      },
      {
        partNumber: 'PC-05',
        name: 'Tubo Reto Flangeado 630 mm',
        qty: 1,
        params: {
          category: 'straight',
          lengthMm: 630,
          outerDiameterMm: null,
          startEnd: { endType: 'flange' },
          endEnd: { endType: 'flange' },
        },
        notes: '',
      },
      {
        partNumber: 'PC-06',
        name: 'Tubo Corte Diagonal 800 mm',
        qty: 1,
        params: {
          category: 'diagonal_cut',
          lengthMm: 800,
          outerDiameterMm: null,
          cutEnd: 'end',
          diagonalCut: { angleDeg: 45, orientation: 'top', lengthReference: 'extreme_tip' },
          oppositeEnd: { endType: 'flange' },
        },
        notes: 'Ponteira com corte diagonal de 45°.',
      },
    ];

    const insertPart = db.prepare(
      'INSERT INTO parts (project_id, part_number, name, category, quantity, parameters_json, dimension_offsets_json, geometry_summary_json, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );

    const createdPartIds: number[] = [];
    for (const sp of seedParts) {
      const calc = calculatePartGeometry(sp.params);
      const r = insertPart.run(
        projectId,
        sp.partNumber,
        sp.name,
        sp.params.category,
        sp.qty,
        JSON.stringify(sp.params),
        '{}',
        calc.geometry ? JSON.stringify(calc.geometry.summary) : null,
        sp.notes,
        ts,
        ts,
      );
      createdPartIds.push(Number(r.lastInsertRowid));
    }

    const titleBlock: TitleBlockData = {
      company: '',
      client: 'Projeto Modelo Editável',
      project: 'REF-TESTE-02',
      description: 'TUBULAÇÃO PARA SISTEMA DE ESCAPE',
      author: '',
      reviewer: '',
      date: ts.slice(0, 10),
      scale: 'AUTO',
      sheetNumber: '01/01',
      revision: '00',
    };

    db.prepare(
      'INSERT INTO sheets (project_id, name, format, orientation, part_ids_json, include_bom, title_block_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      projectId,
      'Prancha 01 — Conjunto e Tubos',
      'A3',
      'landscape',
      JSON.stringify(createdPartIds.slice(0, 4)),
      1,
      JSON.stringify(titleBlock),
      ts,
      ts,
    );

    const insertBom = db.prepare(
      'INSERT INTO bom_items (project_id, part_id, code, description, quantity, unit, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    insertBom.run(projectId, null, 'FIX-M12-01', 'Parafuso sextavado M12 x 40', 24, 'UN', 'Informado pelo usuário');
    insertBom.run(projectId, null, 'FIX-M12-02', 'Porca sextavada M12', 24, 'UN', 'Informado pelo usuário');
    insertBom.run(projectId, null, 'FIX-M12-03', 'Arruela lisa M12', 48, 'UN', 'Informado pelo usuário');
    insertBom.run(projectId, null, 'FIX-M12-04', 'Arruela de pressão M12', 24, 'UN', 'Informado pelo usuário');
    insertBom.run(projectId, null, 'VED-GR-01', 'Junta grafitada', 6, 'UN', 'Informado pelo usuário');
  }
}

export function getAppSettings(): AppSettings {
  const row = db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get('app') as
    | { value_json: string }
    | undefined;
  if (!row) return DEFAULT_APP_SETTINGS;
  const parsed = JSON.parse(row.value_json) as Partial<AppSettings>;
  return {
    ...DEFAULT_APP_SETTINGS,
    ...parsed,
    representation: { ...DEFAULT_APP_SETTINGS.representation, ...(parsed.representation ?? {}) },
    dimensioning: { ...DEFAULT_APP_SETTINGS.dimensioning, ...(parsed.dimensioning ?? {}) },
    layers: { ...DEFAULT_APP_SETTINGS.layers, ...(parsed.layers ?? {}) },
  };
}

export function saveAppSettings(next: AppSettings): AppSettings {
  db.prepare(
    'INSERT INTO app_settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
  ).run('app', JSON.stringify(next));
  return next;
}

export function getPresetRadiusMap(): Record<number, number> {
  const rows = db.prepare('SELECT id, radius_mm FROM bend_radius_presets').all() as {
    id: number;
    radius_mm: number;
  }[];
  const map: Record<number, number> = {};
  for (const r of rows) map[r.id] = r.radius_mm;
  return map;
}

export function mapProjectRow(row: Record<string, unknown>, partsCount: number): ProjectRecord {
  return {
    id: Number(row.id),
    code: String(row.code),
    name: String(row.name),
    client: String(row.client),
    description: String(row.description),
    status: String(row.status),
    partsCount,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapPartRow(row: Record<string, unknown>): PartRecord {
  return {
    id: Number(row.id),
    projectId: Number(row.project_id),
    partNumber: String(row.part_number),
    name: String(row.name),
    category: String(row.category) as PartParameters['category'],
    quantity: Number(row.quantity),
    parameters: JSON.parse(String(row.parameters_json)),
    dimensionOffsets: JSON.parse(String(row.dimension_offsets_json || '{}')),
    geometrySummary: row.geometry_summary_json ? JSON.parse(String(row.geometry_summary_json)) : null,
    notes: String(row.notes),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapSheetRow(row: Record<string, unknown>): SheetRecord {
  return {
    id: Number(row.id),
    projectId: Number(row.project_id),
    name: String(row.name),
    format: String(row.format) as SheetRecord['format'],
    orientation: String(row.orientation) as SheetRecord['orientation'],
    partIds: JSON.parse(String(row.part_ids_json || '[]')),
    includeBom: Boolean(row.include_bom),
    titleBlock: JSON.parse(String(row.title_block_json)),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapBomRow(row: Record<string, unknown>): BomItem {
  return {
    id: Number(row.id),
    projectId: Number(row.project_id),
    partId: row.part_id === null || row.part_id === undefined ? null : Number(row.part_id),
    code: String(row.code),
    description: String(row.description),
    quantity: Number(row.quantity),
    unit: String(row.unit),
    notes: String(row.notes),
  };
}

export function listBendPresets(): BendRadiusPreset[] {
  const rows = db
    .prepare('SELECT id, name, nominal_diameter_label, radius_mm, notes FROM bend_radius_presets ORDER BY radius_mm ASC')
    .all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    nominalDiameterLabel: String(r.nominal_diameter_label),
    radiusMm: Number(r.radius_mm),
    notes: String(r.notes),
  }));
}

export function listMaterialCatalog(): MaterialCatalogItem[] {
  const rows = db
    .prepare('SELECT id, code, description, unit, default_notes FROM material_catalog ORDER BY code ASC')
    .all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    code: String(r.code),
    description: String(r.description),
    unit: String(r.unit),
    defaultNotes: String(r.default_notes),
  }));
}

export function listPartTemplates(): PartTemplateItem[] {
  const rows = db
    .prepare('SELECT id, name, category, description, parameters_json FROM part_templates ORDER BY id DESC')
    .all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    category: String(r.category) as PartParameters['category'],
    description: String(r.description),
    parameters: JSON.parse(String(r.parameters_json)),
  }));
}
