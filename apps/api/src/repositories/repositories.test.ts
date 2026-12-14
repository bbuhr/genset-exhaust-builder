import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_APP_SETTINGS } from '@genset/contracts';
import { PersistenceError } from '../database/errors.ts';
import { createRepositories } from './index.ts';
import { createInMemorySupabaseClient } from '../test-helpers/inMemorySupabase.ts';

test('Repositories: CRUD completo, relacionamentos FK, cascata, unicidade e registros inexistentes', async () => {
  const { client } = createInMemorySupabaseClient();
  const repos = createRepositories(() => client);
  const ts = '2026-12-04T00:00:00.000Z';

  // Settings default & upsert
  const initialSettings = await repos.settings.getAppSettings();
  assert.equal(initialSettings.defaultSheetFormat, DEFAULT_APP_SETTINGS.defaultSheetFormat);
  await repos.settings.saveAppSettings({ ...initialSettings, companyName: 'Engenharia Teste' });
  const updatedSettings = await repos.settings.getAppSettings();
  assert.equal(updatedSettings.companyName, 'Engenharia Teste');

  // Projects CRUD
  const project = await repos.projects.create({
    code: 'PRJ-01',
    name: 'Projeto Repositório',
    client: 'Cliente A',
    description: 'Teste',
    status: 'em_elaboracao',
    createdAt: ts,
    updatedAt: ts,
  });
  assert.ok(project.id > 0);
  assert.equal(await repos.projects.countAll(), 1);
  assert.equal(await repos.projects.findById(9999), null);

  const renamed = await repos.projects.update(project.id, {
    code: 'PRJ-01',
    name: 'Projeto Atualizado',
    client: 'Cliente A',
    description: 'Desc',
    status: 'aprovado',
    updatedAt: ts,
  });
  assert.equal(renamed?.name, 'Projeto Atualizado');

  // Parts + FK check
  await assert.rejects(
    () =>
      repos.parts.create({
        projectId: 99999,
        partNumber: 'P-ERR',
        name: 'Inválida',
        category: 'straight',
        quantity: 1,
        parameters: {
          category: 'straight',
          lengthMm: 500,
          startEnd: { endType: 'plain' },
          endEnd: { endType: 'plain' },
        },
        dimensionOffsets: {},
        geometrySummary: null,
        notes: '',
        createdAt: ts,
        updatedAt: ts,
      }),
    (err: unknown) => err instanceof PersistenceError && err.code === 'FOREIGN_KEY_VIOLATION',
  );

  const part = await repos.parts.create({
    projectId: project.id,
    partNumber: 'PC-01',
    name: 'Tubo Reto',
    category: 'straight',
    quantity: 2,
    parameters: {
      category: 'straight',
      lengthMm: 1200,
      startEnd: { endType: 'flange' },
      endEnd: { endType: 'plain' },
    },
    dimensionOffsets: { L1: 15 },
    geometrySummary: null,
    notes: 'Nota',
    createdAt: ts,
    updatedAt: ts,
  });
  assert.equal((await repos.parts.countByProjectGrouped()).get(project.id), 1);

  // Sheets & BOM
  const sheet = await repos.sheets.create({
    projectId: project.id,
    name: 'Prancha 01',
    format: 'A3',
    orientation: 'landscape',
    partIds: [part.id],
    includeBom: true,
    titleBlock: {
      company: 'Eng',
      client: 'Cliente A',
      project: 'PRJ-01',
      description: 'Desc',
      author: 'Autor',
      reviewer: 'Rev',
      date: '2026-12-04',
      scale: 'AUTO',
      sheetNumber: '01/01',
      revision: '00',
    },
    createdAt: ts,
    updatedAt: ts,
  });
  assert.deepEqual(sheet.partIds, [part.id]);

  const bom = await repos.bom.create({
    projectId: project.id,
    partId: part.id,
    code: 'MAT-01',
    description: 'Parafuso',
    quantity: 12,
    unit: 'UN',
    notes: '',
  });
  assert.equal(bom.partId, part.id);

  // Deleting part sets bom.part_id to null
  await repos.parts.delete(part.id);
  const bomAfterPartDelete = await repos.bom.listByProject(project.id);
  assert.equal(bomAfterPartDelete[0]?.partId, null);

  // Deleting project cascades sheets & bom
  assert.equal(await repos.projects.delete(project.id), true);
  assert.equal(await repos.projects.delete(project.id), false);
  assert.equal((await repos.sheets.listByProject(project.id)).length, 0);
  assert.equal((await repos.bom.listByProject(project.id)).length, 0);

  // Catalog unique constraint
  await repos.materials.create({
    code: 'MAT-UNIQ',
    description: 'Item 1',
    unit: 'UN',
    defaultNotes: '',
  });
  await assert.rejects(
    () =>
      repos.materials.create({
        code: 'MAT-UNIQ',
        description: 'Item 2',
        unit: 'UN',
        defaultNotes: '',
      }),
    (err: unknown) => err instanceof PersistenceError && err.code === 'UNIQUE_VIOLATION',
  );

  await repos.presets.create({
    name: 'Raio 95',
    nominalDiameterLabel: '3"',
    radiusMm: 95,
    notes: '',
  });
  assert.deepEqual(Object.values(await repos.presets.getRadiusMap()), [95]);

  await repos.templates.create({
    name: 'Modelo Reto',
    category: 'straight',
    description: '',
    parameters: {
      category: 'straight',
      lengthMm: 1000,
      startEnd: { endType: 'plain' },
      endEnd: { endType: 'plain' },
    },
  });
  assert.equal((await repos.templates.list()).length, 1);
});
