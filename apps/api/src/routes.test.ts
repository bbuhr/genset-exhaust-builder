import assert from 'node:assert/strict';
import test from 'node:test';
import { createApiApp, createRepositories, createServices } from './app.ts';
import { resetSupabaseClient } from './database/supabase.ts';
import { ensureInitialSeedData } from './services/seed.service.ts';
import { createInMemorySupabaseClient } from './test-helpers/inMemorySupabase.ts';

test('API: Dashboard, CRUD Projetos/Peças/Pranchas/BOM, Catálogos, Cálculo CAD e Exportações DXF/PDF/XLSX/DWG', async () => {
  const { client, db } = createInMemorySupabaseClient();
  const repos = createRepositories(() => client);
  await ensureInitialSeedData(repos);
  const services = createServices(repos);
  const app = createApiApp({
    mountRoot: false,
    services,
    healthCheck: async () => ({ configured: true, connected: true }),
  });

  const server = app.listen(0);
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}/api`;
  const netlifyBase = `http://127.0.0.1:${addr.port}/.netlify/functions/api`;

  try {
    const health = (await (await fetch(`${base}/health`)).json()) as {
      status: string;
      database: { provider: string; configured: boolean; connected: boolean };
    };
    assert.equal(health.status, 'ok');
    assert.equal(health.database.provider, 'supabase');
    assert.equal(health.database.connected, true);

    const dashRes = await fetch(`${base}/dashboard`);
    assert.equal(dashRes.status, 200);
    const dash = (await dashRes.json()) as { totalProjects: number; totalParts: number };
    assert.equal(dash.totalProjects, 1);
    assert.equal(dash.totalParts, 6);

    const createRes = await fetch(`${base}/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'TST-100', name: 'Projeto API Teste', client: 'Cliente X' }),
    });
    assert.equal(createRes.status, 201);
    const proj = (await createRes.json()) as { id: number; code: string };

    const dupRes = await fetch(`${base}/projects/${proj.id}/duplicate`, { method: 'POST' });
    assert.equal(dupRes.status, 201);
    const dupProj = (await dupRes.json()) as { id: number; code: string };
    assert.equal(dupProj.code, 'TST-100-COPIA');

    // XLSX export
    const xlsxRes = await fetch(`${base}/export/xlsx`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: proj.id }),
    });
    assert.equal(xlsxRes.status, 200);
    assert.ok((await xlsxRes.arrayBuffer()).byteLength > 1000);

    const del1 = await fetch(`${base}/projects/${proj.id}`, { method: 'DELETE' });
    const del2 = await fetch(`${base}/projects/${dupProj.id}`, { method: 'DELETE' });
    assert.equal(del1.status, 204);
    assert.equal(del2.status, 204);

    // Exportação DXF de peça
    const dxfRes = await fetch(`${base}/export/dxf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'part',
        view: 'FRONT',
        parameters: {
          category: 'straight',
          lengthMm: 3200,
          startEnd: { endType: 'flange' },
          endEnd: { endType: 'flange' },
        },
      }),
    });
    assert.equal(dxfRes.status, 200);
    const dxfText = await dxfRes.text();
    assert.ok(dxfText.includes('AC1009'));
    assert.ok(dxfText.includes('3200'));

    // Exportação PDF de peça
    const pdfRes = await fetch(`${base}/export/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'part',
        view: 'FRONT',
        parameters: {
          category: 'straight',
          lengthMm: 630,
          startEnd: { endType: 'flange' },
          endEnd: { endType: 'flange' },
        },
      }),
    });
    assert.equal(pdfRes.status, 200);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.equal(pdfBuf.subarray(0, 4).toString(), '%PDF');

    // DWG retorna 422 honesto quando não há ODAFileConverter
    const dwgRes = await fetch(`${base}/export/dwg`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'part',
        view: 'FRONT',
        parameters: {
          category: 'straight',
          lengthMm: 630,
          startEnd: { endType: 'plain' },
          endEnd: { endType: 'plain' },
        },
      }),
    });
    assert.equal(dwgRes.status, 422);
    const dwgJson = (await dwgRes.json()) as { available: boolean; dxfFallbackAvailable: boolean };
    assert.equal(dwgJson.available, false);
    assert.equal(dwgJson.dxfFallbackAvailable, true);

    // Tratamento de falha de persistência -> 503 sem expor detalhes internos
    db.failNextOnTable = { table: 'projects', error: { code: 'ECONNREFUSED', message: 'secret detail' } };
    const failRes = await fetch(`${base}/projects`);
    assert.equal(failRes.status, 503);
    const failJson = (await failRes.json()) as { code: string; message: string };
    assert.equal(failJson.code, 'CONNECTION_ERROR');
    assert.ok(!failJson.message.includes('secret detail'));

    // CORS preflight & prefixo Netlify Functions
    const preflightRes = await fetch(`${netlifyBase}/health`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://usuario.github.io' },
    });
    assert.equal(preflightRes.status, 204);
    assert.equal(preflightRes.headers.get('access-control-allow-origin'), '*');

    const netlifyHealth = await fetch(`${netlifyBase}/health`);
    assert.equal(netlifyHealth.status, 200);
  } finally {
    server.close();
  }
});

test('API sem credenciais Supabase: retorna 503 CONFIG_MISSING explícito (sem fallback silencioso para SQLite)', async () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  resetSupabaseClient();

  const app = createApiApp({ mountRoot: false });
  const server = app.listen(0);
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}/api`;

  try {
    const healthRes = await fetch(`${base}/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { database: { configured: boolean; connected: boolean } };
    assert.equal(health.database.configured, false);
    assert.equal(health.database.connected, false);

    const dashRes = await fetch(`${base}/dashboard`);
    assert.equal(dashRes.status, 503);
    const body = (await dashRes.json()) as { code: string };
    assert.equal(body.code, 'CONFIG_MISSING');
  } finally {
    server.close();
    if (prevUrl !== undefined) process.env.SUPABASE_URL = prevUrl;
    if (prevKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    resetSupabaseClient();
  }
});
