import assert from 'node:assert/strict';
import test from 'node:test';
import { createApiApp, createRepositories, createServices } from '../app.ts';
import { PersistenceError } from '../database/errors.ts';
import { checkSupabaseHealth, createSupabaseAdminClient } from '../database/supabase.ts';

const testUrl = (process.env.SUPABASE_TEST_URL ?? '').trim();
const testKey = (process.env.SUPABASE_TEST_SERVICE_ROLE_KEY ?? '').trim();

test(
  'Integração real Supabase (conexão, CRUD HTTP, FKs e exportações DXF/PDF/XLSX)',
  {
    skip:
      !testUrl || !testKey
        ? 'Credenciais SUPABASE_TEST_URL e SUPABASE_TEST_SERVICE_ROLE_KEY não configuradas no ambiente.'
        : false,
  },
  async () => {
    // 1. Valida credenciais inválidas sem expor segredos
    const badClient = createSupabaseAdminClient(testUrl, 'invalid-key-for-test');
    const badRepos = createRepositories(() => badClient);
    await assert.rejects(
      () => badRepos.projects.countAll(),
      (err: unknown) => err instanceof PersistenceError && err.statusCode === 503,
    );

    // 2. Sobe API real conectada ao Supabase de teste
    const client = createSupabaseAdminClient(testUrl, testKey);
    const repos = createRepositories(() => client);
    const services = createServices(repos);
    const app = createApiApp({
      mountRoot: false,
      services,
      healthCheck: async () => {
        const { error } = await client.from('app_settings').select('key').limit(1);
        return error
          ? { configured: true, connected: false, errorCode: error.code }
          : { configured: true, connected: true };
      },
    });
    assert.ok(typeof checkSupabaseHealth === 'function');

    const server = app.listen(0);
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}/api`;

    let createdProjectId: number | null = null;
    try {
      const health = (await (await fetch(`${base}/health`)).json()) as {
        database: { connected: boolean };
      };
      assert.equal(health.database.connected, true);

      // Criar projeto de teste
      const createProj = await fetch(`${base}/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: `IT-${Date.now()}`,
          name: 'Projeto Integração Real Supabase',
          client: 'QA Supabase',
          description: 'Registro temporário de validação',
        }),
      });
      assert.equal(createProj.status, 201);
      const proj = (await createProj.json()) as { id: number; name: string };
      createdProjectId = proj.id;

      // Consultar e atualizar projeto
      const listProj = await fetch(`${base}/projects`);
      assert.equal(listProj.status, 200);
      const projectsList = (await listProj.json()) as { id: number }[];
      assert.ok(projectsList.some((p) => p.id === proj.id));

      const updProj = await fetch(`${base}/projects/${proj.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Projeto Integração Real Atualizado' }),
      });
      assert.equal(updProj.status, 200);
      assert.equal(((await updProj.json()) as { name: string }).name, 'Projeto Integração Real Atualizado');

      // Criar peça + validar FK inexistente
      const fkFail = await fetch(`${base}/projects/99999999/parts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          partNumber: 'IT-ERR',
          name: 'Sem Projeto',
          parameters: {
            category: 'straight',
            lengthMm: 500,
            startEnd: { endType: 'plain' },
            endEnd: { endType: 'plain' },
          },
        }),
      });
      assert.equal(fkFail.status, 404);

      const createPart = await fetch(`${base}/projects/${proj.id}/parts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          partNumber: 'IT-P01',
          name: 'Tubo Reto Integração',
          quantity: 1,
          parameters: {
            category: 'straight',
            lengthMm: 1000,
            startEnd: { endType: 'flange' },
            endEnd: { endType: 'plain' },
          },
        }),
      });
      assert.equal(createPart.status, 201);
      const part = (await createPart.json()) as { id: number; projectId: number };
      assert.equal(part.projectId, proj.id);

      // Criar prancha & BOM
      const createSheet = await fetch(`${base}/projects/${proj.id}/sheets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Prancha IT-01',
          format: 'A3',
          orientation: 'landscape',
          partIds: [part.id],
          includeBom: true,
          titleBlock: {
            company: 'Engenharia',
            client: 'QA Supabase',
            project: 'IT',
            description: 'Teste Real',
            author: 'QA',
            reviewer: 'QA',
            date: '2026-12-04',
            scale: 'AUTO',
            sheetNumber: '01/01',
            revision: '00',
          },
        }),
      });
      assert.equal(createSheet.status, 201);

      const createBom = await fetch(`${base}/projects/${proj.id}/bom`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          partId: part.id,
          code: 'IT-MAT-01',
          description: 'Junta Teste',
          quantity: 2,
          unit: 'UN',
          notes: 'Teste integração',
        }),
      });
      assert.equal(createBom.status, 201);

      // Exportações DXF, PDF, XLSX usando os dados reais persistidos
      const dxf = await fetch(`${base}/export/dxf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'sheet',
          projectId: proj.id,
          partIds: [part.id],
          format: 'A3',
          orientation: 'landscape',
          includeBom: true,
        }),
      });
      assert.equal(dxf.status, 200);
      assert.ok((await dxf.text()).includes('AC1009'));

      const pdf = await fetch(`${base}/export/pdf`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'sheet',
          projectId: proj.id,
          partIds: [part.id],
          format: 'A3',
          orientation: 'landscape',
          includeBom: true,
        }),
      });
      assert.equal(pdf.status, 200);
      assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');

      const xlsx = await fetch(`${base}/export/xlsx`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: proj.id }),
      });
      assert.equal(xlsx.status, 200);
      assert.ok((await xlsx.arrayBuffer()).byteLength > 1000);
    } finally {
      if (createdProjectId !== null) {
        await fetch(`${base}/projects/${createdProjectId}`, { method: 'DELETE' }).catch(() => {});
      }
      server.close();
    }
  },
);
