import assert from 'node:assert/strict';
import test from 'node:test';
import { DomainError, PersistenceError } from '../database/errors.ts';
import { createRepositories } from '../repositories/index.ts';
import { createServices } from './index.ts';
import { ensureInitialSeedData } from './seed.service.ts';
import {
  createInMemorySupabaseClient,
  InMemorySupabaseDatabase,
} from '../test-helpers/inMemorySupabase.ts';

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

test('Services Ownership: verifica propriedade em listagens, deletes, partIds cruzados e exportações', async () => {
  const db = new InMemorySupabaseDatabase();
  const seed = createInMemorySupabaseClient(db);
  await ensureInitialSeedData(createRepositories(() => seed.client));

  const userA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const userB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  const svcA = createServices(
    createRepositories(() => createInMemorySupabaseClient(db, { rlsUserId: userA }).client, {
      userId: userA,
    }),
  );
  const svcB = createServices(
    createRepositories(() => createInMemorySupabaseClient(db, { rlsUserId: userB }).client, {
      userId: userB,
    }),
  );

  const projA = await svcA.projects.createProject({ code: 'A1', name: 'Projeto A' });
  const projB = await svcB.projects.createProject({ code: 'B1', name: 'Projeto B' });
  const partB = await svcB.parts.createPart(projB.id, {
    partNumber: 'PB-1',
    name: 'Peça B',
    parameters: {
      category: 'straight',
      lengthMm: 700,
      startEnd: { endType: 'plain' },
      endEnd: { endType: 'plain' },
    },
  });

  await assert.rejects(
    () => svcA.parts.listParts(projB.id),
    (err: unknown) => err instanceof DomainError && err.statusCode === 404,
  );
  await assert.rejects(
    () => svcA.sheets.listSheets(projB.id),
    (err: unknown) => err instanceof DomainError && err.statusCode === 404,
  );
  await assert.rejects(
    () => svcA.bom.listBom(projB.id),
    (err: unknown) => err instanceof DomainError && err.statusCode === 404,
  );
  await assert.rejects(
    () => svcA.sheets.deleteSheet(9999),
    (err: unknown) => err instanceof DomainError && err.statusCode === 404,
  );
  await assert.rejects(
    () => svcA.bom.deleteBomItem(9999),
    (err: unknown) => err instanceof DomainError && err.statusCode === 404,
  );
  await assert.rejects(
    () =>
      svcA.sheets.createSheet(projA.id, {
        name: 'Prancha Inválida',
        partIds: [partB.id],
        titleBlock: {
          company: 'A',
          client: 'A',
          project: 'A1',
          description: 'D',
          author: 'A',
          reviewer: 'A',
          date: '2026-12-14',
          scale: 'AUTO',
          sheetNumber: '01/01',
          revision: '00',
        },
      }),
    (err: unknown) => err instanceof DomainError && err.statusCode === 404,
  );
  await assert.rejects(
    () => svcA.exports.exportXlsx({ projectId: projB.id }),
    (err: unknown) => err instanceof DomainError && err.statusCode === 404,
  );
  await assert.rejects(
    () => svcA.exports.exportDxf({ mode: 'sheet', projectId: projB.id }),
    (err: unknown) => err instanceof DomainError && err.statusCode === 404,
  );

  // Registro global da biblioteca retorna 403 ao tentar excluir
  const presets = await svcA.library.listBendPresets();
  await assert.rejects(
    () => svcA.library.deleteBendPreset(presets[0].id),
    (err: unknown) => err instanceof DomainError && err.statusCode === 403,
  );
});

test('Services Segurança: defesa em profundidade (sem RLS), validação de projectId e validação de campos na atualização', async () => {
  const db = new InMemorySupabaseDatabase();
  const userA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const userB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  // Clientes SEM simulação de RLS para comprovar que a camada de serviço/repositório
  // ainda bloqueia atualização/exclusão cruzada de projetos e peças por defesa em profundidade.
  const svcANoRls = createServices(
    createRepositories(() => createInMemorySupabaseClient(db).client, { userId: userA }),
  );
  const svcBNoRls = createServices(
    createRepositories(() => createInMemorySupabaseClient(db).client, { userId: userB }),
  );

  const projA = await svcANoRls.projects.createProject({
    code: 'DEF-A',
    name: 'Projeto A Original',
    client: 'Cliente A',
  });
  const projB = await svcBNoRls.projects.createProject({
    code: 'DEF-B',
    name: 'Projeto B Original',
    client: 'Cliente B',
  });

  const partA = await svcANoRls.parts.createPart(projA.id, {
    partNumber: 'PA-01',
    name: 'Peça A Original',
    quantity: 2,
    parameters: {
      category: 'straight',
      lengthMm: 900,
      startEnd: { endType: 'plain' },
      endEnd: { endType: 'plain' },
    },
  });
  const sheetA = await svcANoRls.sheets.createSheet(projA.id, {
    name: 'Prancha A',
    partIds: [partA.id],
    titleBlock: {
      company: 'A',
      client: 'CA',
      project: 'DEF-A',
      description: 'Desc',
      author: 'A',
      reviewer: 'A',
      date: '2026-12-16',
      scale: 'AUTO',
      sheetNumber: '01/01',
      revision: '00',
    },
  });
  const bomA = await svcANoRls.bom.createBomItem(projA.id, {
    partId: partA.id,
    code: 'MAT-A',
    description: 'Junta A',
    quantity: 1,
    unit: 'UN',
  });

  // Sem RLS: Usuário B não atualiza nem exclui projeto de A
  await assert.rejects(
    () => svcBNoRls.projects.updateProject(projA.id, { name: 'Invadido' }),
    (err: unknown) => err instanceof DomainError && err.statusCode === 404,
  );
  await assert.rejects(
    () => svcBNoRls.projects.deleteProject(projA.id),
    (err: unknown) => err instanceof DomainError && err.statusCode === 404,
  );

  // Sem RLS: Usuário B não atualiza nem exclui peça de A e não gera efeitos colaterais
  await assert.rejects(
    () => svcBNoRls.parts.updatePart(partA.id, { name: 'Peça Invadida' }),
    (err: unknown) => err instanceof DomainError && err.statusCode === 404,
  );
  await assert.rejects(
    () => svcBNoRls.parts.deletePart(partA.id),
    (err: unknown) => err instanceof DomainError && err.statusCode === 404,
  );

  const storedProjA = db.tables.projects.rows.find((r) => Number(r.id) === projA.id);
  const storedPartA = db.tables.parts.rows.find((r) => Number(r.id) === partA.id);
  const storedSheetA = db.tables.sheets.rows.find((r) => Number(r.id) === sheetA.id);
  const storedBomA = db.tables.bom_items.rows.find((r) => Number(r.id) === bomA.id);
  assert.equal(storedProjA?.name, 'Projeto A Original');
  assert.equal(storedPartA?.name, 'Peça A Original');
  assert.deepEqual(storedSheetA?.part_ids_json, [partA.id]);
  assert.equal(storedBomA?.part_id, partA.id);

  // Validação de campos em updateProject + trim + proteção de user_id/id
  for (const invalidProjPayload of [
    { code: '' },
    { code: '   ' },
    { name: '' },
    { name: '   ' },
    { code: 123 as unknown as string },
    { name: null as unknown as string },
  ]) {
    await assert.rejects(
      () => svcANoRls.projects.updateProject(projA.id, invalidProjPayload),
      (err: unknown) => err instanceof DomainError && err.statusCode === 400,
    );
  }

  const updatedProjA = await svcANoRls.projects.updateProject(projA.id, {
    code: '  DEF-A2  ',
    name: '  Projeto A Editado  ',
    user_id: userB,
    userId: userB,
    id: 9999,
  } as Record<string, unknown>);
  assert.equal(updatedProjA.code, 'DEF-A2');
  assert.equal(updatedProjA.name, 'Projeto A Editado');
  assert.equal(updatedProjA.id, projA.id);
  assert.equal(
    db.tables.projects.rows.find((r) => Number(r.id) === projA.id)?.user_id,
    userA,
  );

  // Validação explícita de projectId/project_id e campos editáveis em updatePart
  for (const badProjectIdPayload of [
    { projectId: projB.id },
    { project_id: projB.id },
    { projectId: projA.id, project_id: projB.id },
    { projectId: 'abc' },
    { projectId: null },
    { projectId: 0 },
  ]) {
    await assert.rejects(
      () => svcANoRls.parts.updatePart(partA.id, badProjectIdPayload),
      (err: unknown) => err instanceof DomainError && err.statusCode === 400,
    );
  }

  for (const badPartFields of [
    { partNumber: '' },
    { partNumber: '   ' },
    { name: '' },
    { name: '   ' },
    { quantity: 0 },
    { quantity: -1 },
    { quantity: 1.5 },
    { quantity: Number.NaN },
    { quantity: 'abc' as unknown as number },
    { quantity: null as unknown as number },
  ]) {
    await assert.rejects(
      () => svcANoRls.parts.updatePart(partA.id, badPartFields),
      (err: unknown) => err instanceof DomainError && err.statusCode === 400,
    );
  }

  // projectId e project_id iguais ao projeto real são aceitos normalmente; user_id/userId são ignorados
  const updatedPartA = await svcANoRls.parts.updatePart(partA.id, {
    projectId: projA.id,
    project_id: projA.id,
    user_id: userB,
    userId: userB,
    partNumber: '  PA-01-REV  ',
    name: '  Peça A Editada  ',
    quantity: 3,
  });
  assert.equal(updatedPartA.projectId, projA.id);
  assert.equal(updatedPartA.partNumber, 'PA-01-REV');
  assert.equal(updatedPartA.name, 'Peça A Editada');
  assert.equal(updatedPartA.quantity, 3);
  assert.equal(
    db.tables.parts.rows.find((r) => Number(r.id) === partA.id)?.project_id,
    projA.id,
  );

  // Exclusão autorizada pelo dono funciona normalmente
  await svcANoRls.parts.deletePart(partA.id);
  assert.equal(db.tables.parts.rows.some((r) => Number(r.id) === partA.id), false);
});
