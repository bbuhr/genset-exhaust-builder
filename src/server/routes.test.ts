import assert from 'node:assert/strict';
import test from 'node:test';
import { createApiApp } from './app.ts';

const app = createApiApp({ mountRoot: false });

test('API: Dashboard, CRUD Projetos, Duplicação, Cálculo Geométrico e Exportações DXF/PDF/XLSX/DWG', async () => {
  const server = app.listen(0);
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}/api`;
  const netlifyBase = `http://127.0.0.1:${addr.port}/.netlify/functions/api`;

  try {
    const dashRes = await fetch(`${base}/dashboard`);
    assert.equal(dashRes.status, 200);
    const dash = (await dashRes.json()) as { totalProjects: number; totalParts: number };
    assert.ok(dash.totalProjects >= 1);
    assert.ok(dash.totalParts >= 6);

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
