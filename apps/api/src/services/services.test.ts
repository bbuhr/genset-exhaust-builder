import assert from 'node:assert/strict';
import test from 'node:test';
import { DomainError, PersistenceError } from '../database/errors.ts';
import { createRepositories } from '../repositories/index.ts';
import { createServices } from './index.ts';
import { ensureInitialSeedData } from './seed.service.ts';
import { createInMemorySupabaseClient } from '../test-helpers/inMemorySupabase.ts';

test('Services: CRUD completo de projetos/peças/pranchas/BOM/biblioteca, validação CAD e rollback de duplicação', async () => {
  const { client, db } = createInMemorySupabaseClient();
  const repos = createRepositories(() => client);
  await ensureInitialSeedData(repos);
  const services = createServices(repos);

  // Seed idempotente
  const dash = await services.dashboard.getDashboard();
  assert.equal(dash.totalProjects, 1);
  assert.equal(dash.totalParts, 6);
  assert.equal(dash.totalSheets, 1);

  // Validação de entrada ao criar projeto
  await assert.rejects(
    () => services.projects.createProject({ code: '', name: '' }),
    (err: unknown) => err instanceof DomainError && err.statusCode === 400,
  );

  // Criação + Edição + Duplicação de projeto
  const created = await services.projects.createProject({
    code: 'SRV-01',
    name: 'Projeto Serviço',
    client: 'Cliente S',
  });
  const updated = await services.projects.updateProject(created.id, { name: 'Projeto Serviço v2' });
  assert.equal(updated.name, 'Projeto Serviço v2');

  const part = await services.parts.createPart(created.id, {
    partNumber: 'P-01',
    name: 'Tubo Curvo',
    quantity: 1,
    parameters: {
      category: 'bend',
      outerDiameterMm: 100,
      entryLengthMm: 300,
      exitLengthMm: 400,
      legDimensionMode: 'centerline_to_end',
      bendAngleDeg: 90,
      bendRadiusMm: 150,
      initialDirection: '+X',
      bendDirection: '+Z',
      startEnd: { endType: 'flange' },
      endEnd: { endType: 'plain' },
    },
  });
  assert.ok((part.geometrySummary?.totalCenterlineLengthMm ?? 0) > 0);

  // Rejeição geométrica inválida -> 422
  await assert.rejects(
    () =>
      services.parts.createPart(created.id, {
        partNumber: 'P-ERR',
        name: 'Inválida',
        parameters: {
          category: 'straight',
          lengthMm: -10,
          startEnd: { endType: 'plain' },
          endEnd: { endType: 'plain' },
        },
      }),
    (err: unknown) => err instanceof DomainError && err.statusCode === 422,
  );

  const sheet = await services.sheets.createSheet(created.id, {
    name: 'Prancha Teste',
    partIds: [part.id],
    titleBlock: {
      company: 'Eng',
      client: 'Cliente S',
      project: 'SRV-01',
      description: 'Desc',
      author: 'A',
      reviewer: 'R',
      date: '2026-12-04',
      scale: 'AUTO',
      sheetNumber: '01/01',
      revision: '00',
    },
  });
  assert.equal(sheet.name, 'Prancha Teste');

  const bom = await services.bom.createBomItem(created.id, {
    partId: part.id,
    code: 'JNT-01',
    description: 'Junta',
    quantity: 2,
    unit: 'UN',
  });
  assert.equal(bom.code, 'JNT-01');

  const cloned = await services.projects.duplicateProject(created.id);
  assert.equal(cloned.code, 'SRV-01-COPIA');
  assert.equal(cloned.partsCount, 1);

  // Simula falha parcial na duplicação -> rollback remove projeto órfão clonado
  const countBeforeFail = await repos.projects.countAll();
  db.failNextOnTable = { table: 'parts', error: { code: '57014', message: 'timeout' } };
  await assert.rejects(
    () => services.projects.duplicateProject(created.id),
    (err: unknown) => err instanceof PersistenceError && err.code === 'TIMEOUT',
  );
  assert.equal(await repos.projects.countAll(), countBeforeFail);

  // Biblioteca e configurações
  const preset = await services.library.createBendPreset({ name: 'Raio 250', radiusMm: 250 });
  assert.equal(preset.radiusMm, 250);
  const s = await services.settings.getSettings();
  await services.settings.updateSettings({ ...s, companyName: 'Empresa Nova' });
  assert.equal((await services.settings.getSettings()).companyName, 'Empresa Nova');
});
