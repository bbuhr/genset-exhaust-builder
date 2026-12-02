import { Router } from 'express';
import { exportEntitiesToDxf } from '../cad/dxfExporter.ts';
import { calculatePartGeometry } from '../cad/engine.ts';
import { buildTechnicalSheet } from '../cad/sheetLayout.ts';
import type { AppSettings, PartParameters, SheetFormat, TitleBlockData } from '../cad/types.ts';
import {
  db,
  getAppSettings,
  getPresetRadiusMap,
  listBendPresets,
  listMaterialCatalog,
  listPartTemplates,
  mapBomRow,
  mapPartRow,
  mapProjectRow,
  mapSheetRow,
  saveAppSettings,
} from './db.ts';
import { generateBomXlsxBuffer, generatePdfBuffer, tryConvertDxfToDwg } from './exporters.ts';

export const apiRouter = Router();

function nowIso(): string {
  return new Date().toISOString();
}

apiRouter.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

apiRouter.get('/dashboard', (_req, res) => {
  const totalProjects = (db.prepare('SELECT COUNT(*) as c FROM projects').get() as { c: number }).c;
  const totalParts = (db.prepare('SELECT COUNT(*) as c FROM parts').get() as { c: number }).c;
  const totalSheets = (db.prepare('SELECT COUNT(*) as c FROM sheets').get() as { c: number }).c;

  const countsRows = db
    .prepare('SELECT project_id, COUNT(*) as c FROM parts GROUP BY project_id')
    .all() as { project_id: number; c: number }[];
  const countsMap = new Map(countsRows.map((r) => [r.project_id, r.c]));

  const recentRows = db
    .prepare('SELECT * FROM projects ORDER BY updated_at DESC LIMIT 6')
    .all() as Record<string, unknown>[];

  res.json({
    totalProjects,
    totalParts,
    totalSheets,
    recentProjects: recentRows.map((r) => mapProjectRow(r, countsMap.get(Number(r.id)) ?? 0)),
  });
});

// ==================== PROJETOS ====================
apiRouter.get('/projects', (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const countsRows = db
    .prepare('SELECT project_id, COUNT(*) as c FROM parts GROUP BY project_id')
    .all() as { project_id: number; c: number }[];
  const countsMap = new Map(countsRows.map((r) => [r.project_id, r.c]));

  const rows = db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all() as Record<
    string,
    unknown
  >[];
  const mapped = rows
    .map((r) => mapProjectRow(r, countsMap.get(Number(r.id)) ?? 0))
    .filter((p) => {
      if (!search) return true;
      return (
        p.name.toLowerCase().includes(search) ||
        p.code.toLowerCase().includes(search) ||
        p.client.toLowerCase().includes(search)
      );
    });
  res.json(mapped);
});

apiRouter.post('/projects', (req, res) => {
  const { code, name, client = '', description = '', status = 'em_elaboracao' } = req.body ?? {};
  if (!code?.trim() || !name?.trim()) {
    res.status(400).json({ message: 'Código e nome do projeto são obrigatórios.' });
    return;
  }
  const ts = nowIso();
  const r = db
    .prepare(
      'INSERT INTO projects (code, name, client, description, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(code.trim(), name.trim(), String(client), String(description), String(status), ts, ts);
  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(Number(r.lastInsertRowid)) as Record<
    string,
    unknown
  >;
  res.status(201).json(mapProjectRow(row, 0));
});

apiRouter.put('/projects/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ message: 'Projeto não encontrado.' });
    return;
  }
  const {
    code = existing.code,
    name = existing.name,
    client = existing.client,
    description = existing.description,
    status = existing.status,
  } = req.body ?? {};

  if (!String(code).trim() || !String(name).trim()) {
    res.status(400).json({ message: 'Código e nome do projeto são obrigatórios.' });
    return;
  }

  db.prepare(
    'UPDATE projects SET code = ?, name = ?, client = ?, description = ?, status = ?, updated_at = ? WHERE id = ?',
  ).run(String(code).trim(), String(name).trim(), String(client), String(description), String(status), nowIso(), id);

  const count = (db.prepare('SELECT COUNT(*) as c FROM parts WHERE project_id = ?').get(id) as { c: number }).c;
  const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown>;
  res.json(mapProjectRow(updated, count));
});

apiRouter.post('/projects/:id/duplicate', (req, res) => {
  const id = Number(req.params.id);
  const source = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!source) {
    res.status(404).json({ message: 'Projeto não encontrado.' });
    return;
  }
  const ts = nowIso();
  const r = db
    .prepare(
      'INSERT INTO projects (code, name, client, description, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      `${String(source.code)}-COPIA`,
      `${String(source.name)} (Cópia)`,
      String(source.client),
      String(source.description),
      'em_elaboracao',
      ts,
      ts,
    );
  const cloneId = Number(r.lastInsertRowid);

  const parts = db.prepare('SELECT * FROM parts WHERE project_id = ?').all(id) as Record<string, unknown>[];
  const insertPart = db.prepare(
    'INSERT INTO parts (project_id, part_number, name, category, quantity, parameters_json, dimension_offsets_json, geometry_summary_json, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (const p of parts) {
    insertPart.run(
      cloneId,
      String(p.part_number),
      String(p.name),
      String(p.category),
      Number(p.quantity),
      String(p.parameters_json),
      String(p.dimension_offsets_json || '{}'),
      p.geometry_summary_json ? String(p.geometry_summary_json) : null,
      String(p.notes),
      ts,
      ts,
    );
  }

  const bom = db.prepare('SELECT * FROM bom_items WHERE project_id = ?').all(id) as Record<string, unknown>[];
  const insertBom = db.prepare(
    'INSERT INTO bom_items (project_id, part_id, code, description, quantity, unit, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  for (const b of bom) {
    insertBom.run(cloneId, null, String(b.code), String(b.description), Number(b.quantity), String(b.unit), String(b.notes));
  }

  const created = db.prepare('SELECT * FROM projects WHERE id = ?').get(cloneId) as Record<string, unknown>;
  res.status(201).json(mapProjectRow(created, parts.length));
});

apiRouter.delete('/projects/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id FROM projects WHERE id = ?').get(id);
  if (!existing) {
    res.status(404).json({ message: 'Projeto não encontrado.' });
    return;
  }
  db.prepare('DELETE FROM projects WHERE id = ?').run(id);
  res.status(204).end();
});

// ==================== PEÇAS ====================
apiRouter.get('/projects/:projectId/parts', (req, res) => {
  const projectId = Number(req.params.projectId);
  const rows = db
    .prepare('SELECT * FROM parts WHERE project_id = ? ORDER BY id ASC')
    .all(projectId) as Record<string, unknown>[];
  res.json(rows.map(mapPartRow));
});

apiRouter.post('/projects/:projectId/parts', (req, res) => {
  const projectId = Number(req.params.projectId);
  if (!db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId)) {
    res.status(404).json({ message: 'Projeto não encontrado.' });
    return;
  }
  const { partNumber, name, quantity = 1, parameters, dimensionOffsets = {}, notes = '' } = req.body ?? {};
  if (!partNumber?.trim() || !name?.trim() || !parameters) {
    res.status(400).json({ message: 'Identificação, nome e parâmetros da peça são obrigatórios.' });
    return;
  }
  const appSettings = getAppSettings();
  const presetMap = getPresetRadiusMap();
  const calc = calculatePartGeometry(parameters as PartParameters, {
    representation: appSettings.representation,
    dimensioning: appSettings.dimensioning,
    presetRadiusMap: presetMap,
    manualDimensionOffsets: dimensionOffsets,
  });

  if (!calc.valid || !calc.geometry) {
    res.status(422).json({ message: 'Parâmetros geométricos inválidos.', issues: calc.issues });
    return;
  }

  const ts = nowIso();
  const r = db
    .prepare(
      'INSERT INTO parts (project_id, part_number, name, category, quantity, parameters_json, dimension_offsets_json, geometry_summary_json, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      projectId,
      String(partNumber).trim(),
      String(name).trim(),
      parameters.category,
      Math.max(1, Number(quantity)),
      JSON.stringify(parameters),
      JSON.stringify(dimensionOffsets),
      JSON.stringify(calc.geometry.summary),
      String(notes),
      ts,
      ts,
    );

  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(ts, projectId);
  const row = db.prepare('SELECT * FROM parts WHERE id = ?').get(Number(r.lastInsertRowid)) as Record<
    string,
    unknown
  >;
  res.status(201).json(mapPartRow(row));
});

apiRouter.put('/parts/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM parts WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ message: 'Peça não encontrada.' });
    return;
  }
  const existingMapped = mapPartRow(existing);
  const {
    partNumber = existingMapped.partNumber,
    name = existingMapped.name,
    quantity = existingMapped.quantity,
    parameters = existingMapped.parameters,
    dimensionOffsets = existingMapped.dimensionOffsets,
    notes = existingMapped.notes,
  } = req.body ?? {};

  const appSettings = getAppSettings();
  const presetMap = getPresetRadiusMap();
  const calc = calculatePartGeometry(parameters as PartParameters, {
    representation: appSettings.representation,
    dimensioning: appSettings.dimensioning,
    presetRadiusMap: presetMap,
    manualDimensionOffsets: dimensionOffsets,
  });

  if (!calc.valid || !calc.geometry) {
    res.status(422).json({ message: 'Parâmetros geométricos inválidos.', issues: calc.issues });
    return;
  }

  const ts = nowIso();
  db.prepare(
    'UPDATE parts SET part_number = ?, name = ?, category = ?, quantity = ?, parameters_json = ?, dimension_offsets_json = ?, geometry_summary_json = ?, notes = ?, updated_at = ? WHERE id = ?',
  ).run(
    String(partNumber).trim(),
    String(name).trim(),
    parameters.category,
    Math.max(1, Number(quantity)),
    JSON.stringify(parameters),
    JSON.stringify(dimensionOffsets),
    JSON.stringify(calc.geometry.summary),
    String(notes),
    ts,
    id,
  );
  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(ts, existingMapped.projectId);

  const row = db.prepare('SELECT * FROM parts WHERE id = ?').get(id) as Record<string, unknown>;
  res.json(mapPartRow(row));
});

apiRouter.delete('/parts/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT project_id FROM parts WHERE id = ?').get(id) as
    | { project_id: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ message: 'Peça não encontrada.' });
    return;
  }
  db.prepare('DELETE FROM parts WHERE id = ?').run(id);
  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(nowIso(), existing.project_id);
  res.status(204).end();
});

// ==================== MOTOR GEOMÉTRICO ====================
apiRouter.post('/geometry/calculate', (req, res) => {
  const { parameters, manualDimensionOffsets = {} } = req.body ?? {};
  if (!parameters || !parameters.category) {
    res.status(400).json({ message: 'Parâmetros da peça não informados.' });
    return;
  }
  const appSettings = getAppSettings();
  const presetMap = getPresetRadiusMap();
  const result = calculatePartGeometry(parameters as PartParameters, {
    representation: appSettings.representation,
    dimensioning: appSettings.dimensioning,
    presetRadiusMap: presetMap,
    manualDimensionOffsets,
  });
  res.json(result);
});

// ==================== PRANCHAS ====================
apiRouter.get('/projects/:projectId/sheets', (req, res) => {
  const projectId = Number(req.params.projectId);
  const rows = db
    .prepare('SELECT * FROM sheets WHERE project_id = ? ORDER BY id ASC')
    .all(projectId) as Record<string, unknown>[];
  res.json(rows.map(mapSheetRow));
});

apiRouter.post('/projects/:projectId/sheets', (req, res) => {
  const projectId = Number(req.params.projectId);
  const { name, format = 'A3', orientation = 'landscape', partIds = [], includeBom = true, titleBlock } = req.body ?? {};
  if (!name?.trim() || !titleBlock) {
    res.status(400).json({ message: 'Nome da prancha e carimbo são obrigatórios.' });
    return;
  }
  const ts = nowIso();
  const r = db
    .prepare(
      'INSERT INTO sheets (project_id, name, format, orientation, part_ids_json, include_bom, title_block_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      projectId,
      String(name).trim(),
      String(format),
      String(orientation),
      JSON.stringify(partIds),
      includeBom ? 1 : 0,
      JSON.stringify(titleBlock),
      ts,
      ts,
    );
  const row = db.prepare('SELECT * FROM sheets WHERE id = ?').get(Number(r.lastInsertRowid)) as Record<
    string,
    unknown
  >;
  res.status(201).json(mapSheetRow(row));
});

apiRouter.put('/sheets/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM sheets WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ message: 'Prancha não encontrada.' });
    return;
  }
  const mapped = mapSheetRow(existing);
  const {
    name = mapped.name,
    format = mapped.format,
    orientation = mapped.orientation,
    partIds = mapped.partIds,
    includeBom = mapped.includeBom,
    titleBlock = mapped.titleBlock,
  } = req.body ?? {};
  db.prepare(
    'UPDATE sheets SET name = ?, format = ?, orientation = ?, part_ids_json = ?, include_bom = ?, title_block_json = ?, updated_at = ? WHERE id = ?',
  ).run(
    String(name),
    String(format),
    String(orientation),
    JSON.stringify(partIds),
    includeBom ? 1 : 0,
    JSON.stringify(titleBlock),
    nowIso(),
    id,
  );
  const row = db.prepare('SELECT * FROM sheets WHERE id = ?').get(id) as Record<string, unknown>;
  res.json(mapSheetRow(row));
});

apiRouter.delete('/sheets/:id', (req, res) => {
  db.prepare('DELETE FROM sheets WHERE id = ?').run(Number(req.params.id));
  res.status(204).end();
});

// ==================== LISTA DE MATERIAIS (BOM) ====================
apiRouter.get('/projects/:projectId/bom', (req, res) => {
  const projectId = Number(req.params.projectId);
  const rows = db.prepare('SELECT * FROM bom_items WHERE project_id = ? ORDER BY id ASC').all(projectId) as Record<
    string,
    unknown
  >[];
  res.json(rows.map(mapBomRow));
});

apiRouter.post('/projects/:projectId/bom', (req, res) => {
  const projectId = Number(req.params.projectId);
  const { partId = null, code, description, quantity = 1, unit = 'UN', notes = '' } = req.body ?? {};
  if (!code?.trim() || !description?.trim()) {
    res.status(400).json({ message: 'Código e descrição do material são obrigatórios.' });
    return;
  }
  const r = db
    .prepare(
      'INSERT INTO bom_items (project_id, part_id, code, description, quantity, unit, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(projectId, partId, String(code).trim(), String(description).trim(), Number(quantity), String(unit), String(notes));
  const row = db.prepare('SELECT * FROM bom_items WHERE id = ?').get(Number(r.lastInsertRowid)) as Record<
    string,
    unknown
  >;
  res.status(201).json(mapBomRow(row));
});

apiRouter.delete('/bom/:id', (req, res) => {
  db.prepare('DELETE FROM bom_items WHERE id = ?').run(Number(req.params.id));
  res.status(204).end();
});

// ==================== BIBLIOTECA ====================
apiRouter.get('/library/bend-radii', (_req, res) => {
  res.json(listBendPresets());
});

apiRouter.post('/library/bend-radii', (req, res) => {
  const { name, nominalDiameterLabel = '', radiusMm, notes = '' } = req.body ?? {};
  if (!name?.trim() || !(Number(radiusMm) > 0)) {
    res.status(400).json({ message: 'Nome e raio positivo em mm são obrigatórios.' });
    return;
  }
  try {
    const r = db
      .prepare('INSERT INTO bend_radius_presets (name, nominal_diameter_label, radius_mm, notes) VALUES (?, ?, ?, ?)')
      .run(String(name).trim(), String(nominalDiameterLabel), Number(radiusMm), String(notes));
    res.status(201).json({
      id: Number(r.lastInsertRowid),
      name: String(name).trim(),
      nominalDiameterLabel: String(nominalDiameterLabel),
      radiusMm: Number(radiusMm),
      notes: String(notes),
    });
  } catch {
    res.status(400).json({ message: 'Já existe um preset de raio com este nome.' });
  }
});

apiRouter.delete('/library/bend-radii/:id', (req, res) => {
  db.prepare('DELETE FROM bend_radius_presets WHERE id = ?').run(Number(req.params.id));
  res.status(204).end();
});

apiRouter.get('/library/materials', (_req, res) => {
  res.json(listMaterialCatalog());
});

apiRouter.post('/library/materials', (req, res) => {
  const { code, description, unit = 'UN', defaultNotes = '' } = req.body ?? {};
  if (!code?.trim() || !description?.trim()) {
    res.status(400).json({ message: 'Código e descrição são obrigatórios.' });
    return;
  }
  try {
    const r = db
      .prepare('INSERT INTO material_catalog (code, description, unit, default_notes) VALUES (?, ?, ?, ?)')
      .run(String(code).trim(), String(description).trim(), String(unit), String(defaultNotes));
    res.status(201).json({
      id: Number(r.lastInsertRowid),
      code: String(code).trim(),
      description: String(description).trim(),
      unit: String(unit),
      defaultNotes: String(defaultNotes),
    });
  } catch {
    res.status(400).json({ message: 'Código de material já cadastrado.' });
  }
});

apiRouter.delete('/library/materials/:id', (req, res) => {
  db.prepare('DELETE FROM material_catalog WHERE id = ?').run(Number(req.params.id));
  res.status(204).end();
});

apiRouter.get('/library/templates', (_req, res) => {
  res.json(listPartTemplates());
});

apiRouter.post('/library/templates', (req, res) => {
  const { name, description = '', parameters } = req.body ?? {};
  if (!name?.trim() || !parameters?.category) {
    res.status(400).json({ message: 'Nome e parâmetros são obrigatórios.' });
    return;
  }
  try {
    const r = db
      .prepare('INSERT INTO part_templates (name, category, description, parameters_json) VALUES (?, ?, ?, ?)')
      .run(String(name).trim(), parameters.category, String(description), JSON.stringify(parameters));
    res.status(201).json({
      id: Number(r.lastInsertRowid),
      name: String(name).trim(),
      category: parameters.category,
      description: String(description),
      parameters,
    });
  } catch {
    res.status(400).json({ message: 'Já existe um modelo de peça com este nome.' });
  }
});

apiRouter.delete('/library/templates/:id', (req, res) => {
  db.prepare('DELETE FROM part_templates WHERE id = ?').run(Number(req.params.id));
  res.status(204).end();
});

// ==================== CONFIGURAÇÕES ====================
apiRouter.get('/settings', (_req, res) => {
  res.json(getAppSettings());
});

apiRouter.put('/settings', (req, res) => {
  const next = req.body as AppSettings;
  if (!next || !next.representation || !next.layers || !next.dimensioning) {
    res.status(400).json({ message: 'Configuração incompleta.' });
    return;
  }
  res.json(saveAppSettings(next));
});

// ==================== EXPORTAÇÕES CAD / PDF / XLSX / DWG ====================
function buildDrawingEntitiesFromExportPayload(body: Record<string, unknown>) {
  const appSettings = getAppSettings();
  const presetMap = getPresetRadiusMap();

  if (body.mode === 'part' && body.parameters) {
    const calc = calculatePartGeometry(body.parameters as PartParameters, {
      representation: appSettings.representation,
      dimensioning: appSettings.dimensioning,
      presetRadiusMap: presetMap,
      manualDimensionOffsets: (body.dimensionOffsets as Record<string, number>) ?? {},
    });
    if (!calc.valid || !calc.geometry) {
      return { error: 'Geometria inválida para exportação.', issues: calc.issues };
    }
    const view = (typeof body.view === 'string' ? body.view : 'FRONT') as keyof typeof calc.geometry.projections;
    const proj = calc.geometry.projections[view] ?? calc.geometry.projections.FRONT;
    const entities = [...proj.entities, ...proj.dimensions.flatMap((d) => d.entities)];
    const w = Math.max(400, proj.boundingBox.width + 200);
    const h = Math.max(300, proj.boundingBox.height + 200);
    // Translada para quadrante positivo em DXF/PDF
    const dx = -proj.boundingBox.minX + 100;
    const dy = -proj.boundingBox.minY + 100;
    const shifted = entities.map((e) => {
      if (e.entityType === 'line') return { ...e, x1: e.x1 + dx, y1: e.y1 + dy, x2: e.x2 + dx, y2: e.y2 + dy };
      if (e.entityType === 'circle' || e.entityType === 'arc' || e.entityType === 'ellipse')
        return { ...e, cx: e.cx + dx, cy: e.cy + dy };
      if (e.entityType === 'polyline')
        return { ...e, points: e.points.map(([px, py]) => [px + dx, py + dy] as [number, number]) };
      return { ...e, x: e.x + dx, y: e.y + dy };
    });
    return { entities: shifted, widthMm: w, heightMm: h, appSettings };
  }

  // mode === 'sheet'
  const projectId = Number(body.projectId);
  const partIds = Array.isArray(body.partIds) ? body.partIds.map(Number) : [];
  const allPartsRows = db
    .prepare('SELECT * FROM parts WHERE project_id = ? ORDER BY id ASC')
    .all(projectId) as Record<string, unknown>[];
  const parts = allPartsRows
    .map(mapPartRow)
    .filter((p) => (partIds.length > 0 ? partIds.includes(p.id) : true));

  const bomRows = db
    .prepare('SELECT * FROM bom_items WHERE project_id = ? ORDER BY id ASC')
    .all(projectId) as Record<string, unknown>[];
  const bomItems = bomRows.map(mapBomRow);

  const built = buildTechnicalSheet({
    format: (body.format as SheetFormat) || 'A3',
    orientation: body.orientation === 'portrait' ? 'portrait' : 'landscape',
    parts,
    bomItems,
    includeBom: body.includeBom !== false,
    titleBlock: (body.titleBlock as TitleBlockData) || {
      company: appSettings.companyName,
      client: '',
      project: '',
      description: '',
      author: appSettings.defaultAuthor,
      reviewer: appSettings.defaultReviewer,
      date: nowIso().slice(0, 10),
      scale: 'AUTO',
      sheetNumber: '01/01',
      revision: '00',
    },
    appSettings,
    presetRadiusMap: presetMap,
  });

  return { entities: built.entities, widthMm: built.widthMm, heightMm: built.heightMm, appSettings };
}

apiRouter.post('/export/dxf', (req, res) => {
  const built = buildDrawingEntitiesFromExportPayload(req.body ?? {});
  if ('error' in built) {
    res.status(422).json({ message: built.error, issues: built.issues });
    return;
  }
  const dxf = exportEntitiesToDxf(built.entities, built.appSettings.layers, built.widthMm, built.heightMm);
  const filename = typeof req.body?.filename === 'string' ? req.body.filename : 'desenho_escapamento.dxf';
  res.setHeader('Content-Type', 'application/dxf; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(dxf);
});

apiRouter.post('/export/pdf', (req, res) => {
  const built = buildDrawingEntitiesFromExportPayload(req.body ?? {});
  if ('error' in built) {
    res.status(422).json({ message: built.error, issues: built.issues });
    return;
  }
  const pdfBuf = generatePdfBuffer(built.entities, built.appSettings.layers, built.widthMm, built.heightMm);
  const filename = typeof req.body?.filename === 'string' ? req.body.filename : 'prancha_escapamento.pdf';
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(pdfBuf);
});

apiRouter.post('/export/dwg', async (req, res) => {
  const built = buildDrawingEntitiesFromExportPayload(req.body ?? {});
  if ('error' in built) {
    res.status(422).json({ message: built.error, issues: built.issues });
    return;
  }
  const result = await tryConvertDxfToDwg(
    built.entities,
    built.appSettings.layers,
    built.widthMm,
    built.heightMm,
  );
  if (!result.available || !result.dwgBuffer) {
    res.status(422).json({
      available: false,
      message: result.message,
      dxfFallbackAvailable: true,
    });
    return;
  }
  const filename = typeof req.body?.filename === 'string' ? req.body.filename : 'desenho_escapamento.dwg';
  res.setHeader('Content-Type', 'application/acad');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(result.dwgBuffer);
});

apiRouter.post('/export/xlsx', (req, res) => {
  const projectId = Number(req.body?.projectId);
  const proj = db.prepare('SELECT name FROM projects WHERE id = ?').get(projectId) as
    | { name: string }
    | undefined;
  const bomRows = db
    .prepare('SELECT * FROM bom_items WHERE project_id = ? ORDER BY id ASC')
    .all(projectId) as Record<string, unknown>[];
  const xlsxBuf = generateBomXlsxBuffer(proj?.name ?? 'Projeto', bomRows.map(mapBomRow));
  const filename = typeof req.body?.filename === 'string' ? req.body.filename : 'lista_materiais.xlsx';
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(xlsxBuf);
});
