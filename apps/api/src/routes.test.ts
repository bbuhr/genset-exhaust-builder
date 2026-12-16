import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {
  createApiApp,
  createRepositories,
  createServices,
  type AuthenticatedUser,
} from './app.ts';
import { PersistenceError } from './database/errors.ts';
import { checkSupabaseHealth, resetSupabaseClient } from './database/supabase.ts';
import { ensureInitialSeedData } from './services/seed.service.ts';
import {
  createInMemorySupabaseClient,
  InMemorySupabaseDatabase,
} from './test-helpers/inMemorySupabase.ts';

const USER_A: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'usera@escapecad.test',
  role: 'authenticated',
};

const USER_B: AuthenticatedUser = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'userb@escapecad.test',
  role: 'authenticated',
};

function createTestAuthHarness(db: InMemorySupabaseDatabase) {
  const tokenMap = new Map<string, AuthenticatedUser>([
    ['token-user-a', USER_A],
    ['token-user-b', USER_B],
  ]);

  const verifyAccessToken = async (token: string): Promise<AuthenticatedUser> => {
    if (token === 'expired-token' || token === 'revoked-token') {
      throw new PersistenceError(
        'UNAUTHORIZED',
        401,
        'Token de autenticação inválido ou expirado.',
        'UNAUTHORIZED',
      );
    }
    if (token === 'crash-token') {
      throw new Error('Unexpected verifier failure with secret Bearer should-not-leak');
    }
    const user = tokenMap.get(token);
    if (!user) {
      throw new PersistenceError(
        'UNAUTHORIZED',
        401,
        'Token de autenticação inválido ou expirado.',
        'UNAUTHORIZED',
      );
    }
    return user;
  };

  const createRequestServices = (auth: { user: AuthenticatedUser; accessToken: string }) => {
    const { client } = createInMemorySupabaseClient(db, { rlsUserId: auth.user.id });
    const repos = createRepositories(() => client, { userId: auth.user.id });
    return createServices(repos);
  };

  return { verifyAccessToken, createRequestServices };
}

test('API: Dashboard, CRUD Projetos/Peças/Pranchas/BOM, Catálogos, Cálculo CAD e Exportações DXF/PDF/XLSX/DWG (autenticado)', async () => {
  const db = new InMemorySupabaseDatabase();
  // Seed dos dados globais da biblioteca (user_id = NULL) + projeto legado sem dono (user_id = NULL)
  const { client: adminMockClient } = createInMemorySupabaseClient(db);
  await ensureInitialSeedData(createRepositories(() => adminMockClient));

  const { verifyAccessToken, createRequestServices } = createTestAuthHarness(db);
  const app = createApiApp({
    mountRoot: false,
    verifyAccessToken,
    createRequestServices,
    healthCheck: async () => ({ configured: true, connected: true }),
  });

  const server = app.listen(0);
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}/api`;
  const netlifyBase = `http://127.0.0.1:${addr.port}/.netlify/functions/api`;
  const authHeaderA = { Authorization: 'Bearer token-user-a' };

  try {
    // /health permanece pública e limitada a campos operacionais
    const healthRes = await fetch(`${base}/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as Record<string, unknown>;
    assert.deepEqual(health, {
      status: 'ok',
      database: {
        provider: 'supabase',
        configured: true,
        connected: true,
      },
    });

    // Usuário A inicia com 0 projetos próprios (projeto legado ID 1 permanece isolado)
    const dashRes = await fetch(`${base}/dashboard`, { headers: authHeaderA });
    assert.equal(dashRes.status, 200);
    const dash = (await dashRes.json()) as { totalProjects: number; totalParts: number };
    assert.equal(dash.totalProjects, 0);
    assert.equal(dash.totalParts, 0);

    const createRes = await fetch(`${base}/projects`, {
      method: 'POST',
      headers: { ...authHeaderA, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'TST-100', name: 'Projeto API Teste', client: 'Cliente X' }),
    });
    assert.equal(createRes.status, 201);
    const proj = (await createRes.json()) as { id: number; code: string };

    const dupRes = await fetch(`${base}/projects/${proj.id}/duplicate`, {
      method: 'POST',
      headers: authHeaderA,
    });
    assert.equal(dupRes.status, 201);
    const dupProj = (await dupRes.json()) as { id: number; code: string };
    assert.equal(dupProj.code, 'TST-100-COPIA');

    // XLSX export do próprio projeto
    const xlsxRes = await fetch(`${base}/export/xlsx`, {
      method: 'POST',
      headers: { ...authHeaderA, 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: proj.id }),
    });
    assert.equal(xlsxRes.status, 200);
    assert.ok((await xlsxRes.arrayBuffer()).byteLength > 1000);

    const del1 = await fetch(`${base}/projects/${proj.id}`, {
      method: 'DELETE',
      headers: authHeaderA,
    });
    const del2 = await fetch(`${base}/projects/${dupProj.id}`, {
      method: 'DELETE',
      headers: authHeaderA,
    });
    assert.equal(del1.status, 204);
    assert.equal(del2.status, 204);

    // Exportação DXF de peça
    const dxfRes = await fetch(`${base}/export/dxf`, {
      method: 'POST',
      headers: { ...authHeaderA, 'Content-Type': 'application/json' },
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
      headers: { ...authHeaderA, 'Content-Type': 'application/json' },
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
      headers: { ...authHeaderA, 'Content-Type': 'application/json' },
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
    const failRes = await fetch(`${base}/projects`, { headers: authHeaderA });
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

test('API Auth: todas as rotas de domínio exigem JWT válido (401 ausente/inválido/expirado/revogado, 500 apenas em erro interno)', async () => {
  const db = new InMemorySupabaseDatabase();
  const { verifyAccessToken, createRequestServices } = createTestAuthHarness(db);
  const app = createApiApp({
    mountRoot: false,
    verifyAccessToken,
    createRequestServices,
    healthCheck: async () => ({ configured: true, connected: true }),
  });

  const server = app.listen(0);
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}/api`;
  const netlifyBase = `http://127.0.0.1:${addr.port}/.netlify/functions/api`;

  try {
    const protectedEndpoints: { method: string; path: string; body?: unknown }[] = [
      { method: 'GET', path: '/dashboard' },
      { method: 'GET', path: '/projects' },
      { method: 'POST', path: '/projects', body: { code: 'X', name: 'Y' } },
      { method: 'PUT', path: '/projects/1', body: { name: 'Z' } },
      { method: 'POST', path: '/projects/1/duplicate' },
      { method: 'DELETE', path: '/projects/1' },
      { method: 'GET', path: '/projects/1/parts' },
      { method: 'POST', path: '/projects/1/parts', body: {} },
      { method: 'PUT', path: '/parts/1', body: {} },
      { method: 'DELETE', path: '/parts/1' },
      { method: 'POST', path: '/geometry/calculate', body: {} },
      { method: 'GET', path: '/projects/1/sheets' },
      { method: 'POST', path: '/projects/1/sheets', body: {} },
      { method: 'PUT', path: '/sheets/1', body: {} },
      { method: 'DELETE', path: '/sheets/1' },
      { method: 'GET', path: '/projects/1/bom' },
      { method: 'POST', path: '/projects/1/bom', body: {} },
      { method: 'DELETE', path: '/bom/1' },
      { method: 'GET', path: '/library/bend-radii' },
      { method: 'POST', path: '/library/bend-radii', body: {} },
      { method: 'DELETE', path: '/library/bend-radii/1' },
      { method: 'GET', path: '/library/materials' },
      { method: 'POST', path: '/library/materials', body: {} },
      { method: 'DELETE', path: '/library/materials/1' },
      { method: 'GET', path: '/library/templates' },
      { method: 'POST', path: '/library/templates', body: {} },
      { method: 'DELETE', path: '/library/templates/1' },
      { method: 'GET', path: '/settings' },
      { method: 'PUT', path: '/settings', body: {} },
      { method: 'POST', path: '/export/dxf', body: {} },
      { method: 'POST', path: '/export/pdf', body: {} },
      { method: 'POST', path: '/export/dwg', body: {} },
      { method: 'POST', path: '/export/xlsx', body: {} },
    ];

    for (const ep of protectedEndpoints) {
      const res = await fetch(`${base}${ep.path}`, {
        method: ep.method,
        headers: ep.body ? { 'Content-Type': 'application/json' } : undefined,
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(res.status, 401, `Esperado 401 sem token em ${ep.method} ${ep.path}`);
      const json = (await res.json()) as { code: string };
      assert.equal(json.code, 'UNAUTHORIZED');
    }

    // Também bloqueia no prefixo Netlify Functions
    const netlifyNoAuth = await fetch(`${netlifyBase}/projects`);
    assert.equal(netlifyNoAuth.status, 401);

    // Formatos inválidos de header Authorization -> 401
    for (const badAuth of ['Basic abc', 'Bearer', 'Bearer   ', 'Token abc']) {
      const r = await fetch(`${base}/projects`, { headers: { Authorization: badAuth } });
      assert.equal(r.status, 401);
    }

    // Token inválido, expirado, revogado -> 401
    for (const badToken of ['invalid-jwt', 'expired-token', 'revoked-token']) {
      const r = await fetch(`${base}/projects`, {
        headers: { Authorization: `Bearer ${badToken}` },
      });
      assert.equal(r.status, 401);
      const body = (await r.json()) as { code: string; message: string };
      assert.equal(body.code, 'UNAUTHORIZED');
      assert.ok(!body.message.includes(badToken));
    }

    // Falha interna inesperada na validação -> 500 sanitizado
    const crashRes = await fetch(`${base}/projects`, {
      headers: { Authorization: 'Bearer crash-token' },
    });
    assert.equal(crashRes.status, 500);
    const crashBody = (await crashRes.json()) as { message: string };
    assert.ok(!crashBody.message.includes('should-not-leak'));

    // Identidade spoofada enviada pelo cliente (body/headers) é ignorada
    const spoofRes = await fetch(`${base}/projects`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token-user-a',
        'Content-Type': 'application/json',
        'x-user-id': USER_B.id,
      },
      body: JSON.stringify({
        user_id: USER_B.id,
        userId: USER_B.id,
        code: 'SPOOF-CHECK',
        name: 'Projeto Usuário A',
      }),
    });
    assert.equal(spoofRes.status, 201);
    const storedProj = db.tables.projects.rows.find((r) => r.code === 'SPOOF-CHECK');
    assert.equal(storedProj?.user_id, USER_A.id);
  } finally {
    server.close();
  }
});

test('API Isolamento: usuários A e B, dados legados (ID 1), bibliotecas híbridas, configurações e exportações', async () => {
  const db = new InMemorySupabaseDatabase();
  const { client: seedClient } = createInMemorySupabaseClient(db);
  await ensureInitialSeedData(createRepositories(() => seedClient));

  const { verifyAccessToken, createRequestServices } = createTestAuthHarness(db);
  const app = createApiApp({
    mountRoot: false,
    verifyAccessToken,
    createRequestServices,
    healthCheck: async () => ({ configured: true, connected: true }),
  });

  const server = app.listen(0);
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}/api`;
  const headersA = { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' };
  const headersB = { Authorization: 'Bearer token-user-b', 'Content-Type': 'application/json' };

  try {
    // 1. Usuário A cria projeto, peça, prancha, BOM, configurações e itens privados de biblioteca
    const projARes = await fetch(`${base}/projects`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ code: 'PROJ-A', name: 'Projeto A', client: 'Cliente A' }),
    });
    assert.equal(projARes.status, 201);
    const projA = (await projARes.json()) as { id: number };

    const partARes = await fetch(`${base}/projects/${projA.id}/parts`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        partNumber: 'PA-01',
        name: 'Tubo A',
        parameters: {
          category: 'straight',
          lengthMm: 1000,
          startEnd: { endType: 'flange' },
          endEnd: { endType: 'plain' },
        },
      }),
    });
    assert.equal(partARes.status, 201);
    const partA = (await partARes.json()) as { id: number };

    const sheetARes = await fetch(`${base}/projects/${projA.id}/sheets`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        name: 'Prancha A',
        partIds: [partA.id],
        titleBlock: {
          company: 'A',
          client: 'CA',
          project: 'PROJ-A',
          description: 'Desc',
          author: 'A',
          reviewer: 'A',
          date: '2026-12-14',
          scale: 'AUTO',
          sheetNumber: '01/01',
          revision: '00',
        },
      }),
    });
    assert.equal(sheetARes.status, 201);
    const sheetA = (await sheetARes.json()) as { id: number };

    const bomARes = await fetch(`${base}/projects/${projA.id}/bom`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        partId: partA.id,
        code: 'JNT-A',
        description: 'Junta A',
        quantity: 2,
      }),
    });
    assert.equal(bomARes.status, 201);
    const bomA = (await bomARes.json()) as { id: number };

    // Usuário B cria seu próprio projeto para validar tentativa de vínculo cruzado
    const projBRes = await fetch(`${base}/projects`, {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({ code: 'PROJ-B', name: 'Projeto B', client: 'Cliente B' }),
    });
    assert.equal(projBRes.status, 201);
    const projB = (await projBRes.json()) as { id: number };

    // 2. Usuário B não consulta nem manipula recursos do Usuário A nem o projeto legado ID 1
    const listB = (await (await fetch(`${base}/projects`, { headers: headersB })).json()) as {
      id: number;
    }[];
    assert.deepEqual(
      listB.map((p) => p.id),
      [projB.id],
    );

    const dashB = (await (await fetch(`${base}/dashboard`, { headers: headersB })).json()) as {
      totalProjects: number;
      totalParts: number;
      totalSheets: number;
    };
    assert.equal(dashB.totalProjects, 1);
    assert.equal(dashB.totalParts, 0);
    assert.equal(dashB.totalSheets, 0);

    for (const targetProjectId of [1, projA.id]) {
      assert.equal(
        (await fetch(`${base}/projects/${targetProjectId}`, { method: 'PUT', headers: headersB, body: JSON.stringify({ name: 'Hack' }) })).status,
        404,
      );
      assert.equal(
        (await fetch(`${base}/projects/${targetProjectId}/duplicate`, { method: 'POST', headers: headersB })).status,
        404,
      );
      assert.equal(
        (await fetch(`${base}/projects/${targetProjectId}`, { method: 'DELETE', headers: headersB })).status,
        404,
      );
      assert.equal(
        (await fetch(`${base}/projects/${targetProjectId}/parts`, { headers: headersB })).status,
        404,
      );
      assert.equal(
        (await fetch(`${base}/projects/${targetProjectId}/parts`, { method: 'POST', headers: headersB, body: JSON.stringify({ partNumber: 'X', name: 'X', parameters: { category: 'straight', lengthMm: 500, startEnd: { endType: 'plain' }, endEnd: { endType: 'plain' } } }) })).status,
        404,
      );
      assert.equal(
        (await fetch(`${base}/projects/${targetProjectId}/sheets`, { headers: headersB })).status,
        404,
      );
      assert.equal(
        (await fetch(`${base}/projects/${targetProjectId}/bom`, { headers: headersB })).status,
        404,
      );
      assert.equal(
        (await fetch(`${base}/export/dxf`, { method: 'POST', headers: headersB, body: JSON.stringify({ mode: 'sheet', projectId: targetProjectId }) })).status,
        404,
      );
      assert.equal(
        (await fetch(`${base}/export/pdf`, { method: 'POST', headers: headersB, body: JSON.stringify({ mode: 'sheet', projectId: targetProjectId }) })).status,
        404,
      );
      assert.equal(
        (await fetch(`${base}/export/dwg`, { method: 'POST', headers: headersB, body: JSON.stringify({ mode: 'sheet', projectId: targetProjectId }) })).status,
        404,
      );
      assert.equal(
        (await fetch(`${base}/export/xlsx`, { method: 'POST', headers: headersB, body: JSON.stringify({ projectId: targetProjectId }) })).status,
        404,
      );
    }

    // Usuário B não altera nem exclui peça, prancha ou BOM do Usuário A
    assert.equal(
      (await fetch(`${base}/parts/${partA.id}`, { method: 'PUT', headers: headersB, body: JSON.stringify({ name: 'Hack' }) })).status,
      404,
    );
    assert.equal((await fetch(`${base}/parts/${partA.id}`, { method: 'DELETE', headers: headersB })).status, 404);
    assert.equal(
      (await fetch(`${base}/sheets/${sheetA.id}`, { method: 'PUT', headers: headersB, body: JSON.stringify({ name: 'Hack' }) })).status,
      404,
    );
    assert.equal((await fetch(`${base}/sheets/${sheetA.id}`, { method: 'DELETE', headers: headersB })).status, 404);
    assert.equal((await fetch(`${base}/bom/${bomA.id}`, { method: 'DELETE', headers: headersB })).status, 404);

    // Usuário B não vincula peça de A em prancha ou BOM de B
    assert.equal(
      (
        await fetch(`${base}/projects/${projB.id}/sheets`, {
          method: 'POST',
          headers: headersB,
          body: JSON.stringify({
            name: 'Prancha Cruzada',
            partIds: [partA.id],
            titleBlock: {
              company: 'B',
              client: 'CB',
              project: 'PROJ-B',
              description: 'Desc',
              author: 'B',
              reviewer: 'B',
              date: '2026-12-14',
              scale: 'AUTO',
              sheetNumber: '01/01',
              revision: '00',
            },
          }),
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await fetch(`${base}/projects/${projB.id}/bom`, {
          method: 'POST',
          headers: headersB,
          body: JSON.stringify({ partId: partA.id, code: 'X', description: 'Y' }),
        })
      ).status,
      404,
    );

    // 3. Configurações isoladas por usuário e preservação do registro legado
    const settingsA0 = (await (await fetch(`${base}/settings`, { headers: headersA })).json()) as {
      companyName: string;
    };
    const updateARes = await fetch(`${base}/settings`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({ ...settingsA0, companyName: 'Empresa Usuário A' }),
    });
    assert.equal(updateARes.status, 200);

    const settingsB = (await (await fetch(`${base}/settings`, { headers: headersB })).json()) as {
      companyName: string;
    };
    assert.notEqual(settingsB.companyName, 'Empresa Usuário A');
    const legacySettings = db.tables.app_settings.rows.find((r) => r.user_id == null);
    assert.ok(legacySettings);
    assert.notEqual((legacySettings.value_json as { companyName?: string }).companyName, 'Empresa Usuário A');

    // 4. Bibliotecas híbridas: globais consultáveis, globais imutáveis (403), privadas isoladas
    const presetsA = (await (await fetch(`${base}/library/bend-radii`, { headers: headersA })).json()) as {
      id: number;
      name: string;
    }[];
    assert.equal(presetsA.length, 3);
    const globalPresetId = presetsA[0].id;
    assert.equal(
      (await fetch(`${base}/library/bend-radii/${globalPresetId}`, { method: 'DELETE', headers: headersA })).status,
      403,
    );

    const matsA = (await (await fetch(`${base}/library/materials`, { headers: headersA })).json()) as {
      id: number;
    }[];
    assert.equal(matsA.length, 5);
    assert.equal(
      (await fetch(`${base}/library/materials/${matsA[0].id}`, { method: 'DELETE', headers: headersA })).status,
      403,
    );

    const tplsA = (await (await fetch(`${base}/library/templates`, { headers: headersA })).json()) as {
      id: number;
    }[];
    assert.equal(tplsA.length, 3);
    assert.equal(
      (await fetch(`${base}/library/templates/${tplsA[0].id}`, { method: 'DELETE', headers: headersA })).status,
      403,
    );

    // Privados do usuário A: A vê e exclui; B não vê nem exclui
    const privPresetRes = await fetch(`${base}/library/bend-radii`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ name: 'Raio Privado A', radiusMm: 310 }),
    });
    assert.equal(privPresetRes.status, 201);
    const privPreset = (await privPresetRes.json()) as { id: number };

    const presetsB = (await (await fetch(`${base}/library/bend-radii`, { headers: headersB })).json()) as {
      id: number;
    }[];
    assert.equal(presetsB.length, 3);
    assert.equal(
      (await fetch(`${base}/library/bend-radii/${privPreset.id}`, { method: 'DELETE', headers: headersB })).status,
      404,
    );
    assert.equal(
      (await fetch(`${base}/library/bend-radii/${privPreset.id}`, { method: 'DELETE', headers: headersA })).status,
      204,
    );

    // Projeto legado ID 1 permanece intocado e sem proprietário
    const legacyProj = db.tables.projects.rows.find((p) => Number(p.id) === 1);
    assert.ok(legacyProj);
    assert.equal(legacyProj.user_id ?? null, null);
  } finally {
    server.close();
  }
});

test('API Segurança (PUT/DELETE projetos e peças): integridade pós-ataque, projectId, validação de campos e IDs inválidos', async () => {
  const db = new InMemorySupabaseDatabase();
  const { client: seedClient } = createInMemorySupabaseClient(db);
  await ensureInitialSeedData(createRepositories(() => seedClient));

  const { verifyAccessToken, createRequestServices } = createTestAuthHarness(db);
  const app = createApiApp({
    mountRoot: false,
    verifyAccessToken,
    createRequestServices,
    healthCheck: async () => ({ configured: true, connected: true }),
  });

  const server = app.listen(0);
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}/api`;
  const headersA = { Authorization: 'Bearer token-user-a', 'Content-Type': 'application/json' };
  const headersB = { Authorization: 'Bearer token-user-b', 'Content-Type': 'application/json' };

  try {
    const projARes = await fetch(`${base}/projects`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        code: 'SEC-A',
        name: 'Projeto Seguro A',
        client: 'Cliente A',
        description: 'Original',
      }),
    });
    assert.equal(projARes.status, 201);
    const projA = (await projARes.json()) as { id: number; code: string; name: string };

    const projBRes = await fetch(`${base}/projects`, {
      method: 'POST',
      headers: headersB,
      body: JSON.stringify({ code: 'SEC-B', name: 'Projeto B' }),
    });
    assert.equal(projBRes.status, 201);
    const projB = (await projBRes.json()) as { id: number };

    const partARes = await fetch(`${base}/projects/${projA.id}/parts`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        partNumber: 'PA-100',
        name: 'Tubo Original A',
        quantity: 2,
        parameters: {
          category: 'straight',
          lengthMm: 1200,
          startEnd: { endType: 'flange' },
          endEnd: { endType: 'plain' },
        },
      }),
    });
    assert.equal(partARes.status, 201);
    const partA = (await partARes.json()) as { id: number; projectId: number; name: string };

    const sheetARes = await fetch(`${base}/projects/${projA.id}/sheets`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        name: 'Prancha Segura A',
        partIds: [partA.id],
        titleBlock: {
          company: 'A',
          client: 'CA',
          project: 'SEC-A',
          description: 'Desc',
          author: 'A',
          reviewer: 'A',
          date: '2026-12-16',
          scale: 'AUTO',
          sheetNumber: '01/01',
          revision: '00',
        },
      }),
    });
    assert.equal(sheetARes.status, 201);

    const bomARes = await fetch(`${base}/projects/${projA.id}/bom`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        partId: partA.id,
        code: 'JNT-SEC',
        description: 'Junta Segura',
        quantity: 4,
      }),
    });
    assert.equal(bomARes.status, 201);

    // 5.1 Atualização de projeto alheio: B tenta alterar A -> 404 e dados originais intactos
    const crossUpdateProj = await fetch(`${base}/projects/${projA.id}`, {
      method: 'PUT',
      headers: headersB,
      body: JSON.stringify({ code: 'HACK', name: 'Projeto Hackeado', user_id: USER_B.id }),
    });
    assert.equal(crossUpdateProj.status, 404);

    const listAAfterProjAttack = (await (
      await fetch(`${base}/projects`, { headers: { Authorization: headersA.Authorization } })
    ).json()) as { id: number; code: string; name: string; client: string; description: string }[];
    const intactProjA = listAAfterProjAttack.find((p) => p.id === projA.id);
    assert.equal(intactProjA?.code, 'SEC-A');
    assert.equal(intactProjA?.name, 'Projeto Seguro A');
    assert.equal(intactProjA?.client, 'Cliente A');
    assert.equal(
      db.tables.projects.rows.find((r) => Number(r.id) === projA.id)?.user_id,
      USER_A.id,
    );

    // Tentativa de alterar user_id/id no PUT pelo próprio dono não modifica propriedade nem ID; valida trim
    const ownUpdateProj = await fetch(`${base}/projects/${projA.id}`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({
        id: 99999,
        user_id: USER_B.id,
        userId: USER_B.id,
        code: '  SEC-A-REV  ',
        name: '  Projeto Seguro A Rev  ',
      }),
    });
    assert.equal(ownUpdateProj.status, 200);
    const ownUpdatedProjJson = (await ownUpdateProj.json()) as { id: number; code: string; name: string };
    assert.equal(ownUpdatedProjJson.id, projA.id);
    assert.equal(ownUpdatedProjJson.code, 'SEC-A-REV');
    assert.equal(ownUpdatedProjJson.name, 'Projeto Seguro A Rev');
    assert.equal(
      db.tables.projects.rows.find((r) => Number(r.id) === projA.id)?.user_id,
      USER_A.id,
    );

    for (const invalidProjBody of [{ code: '' }, { code: '   ' }, { name: '' }, { name: '   ' }]) {
      const r = await fetch(`${base}/projects/${projA.id}`, {
        method: 'PUT',
        headers: headersA,
        body: JSON.stringify(invalidProjBody),
      });
      assert.equal(r.status, 400);
    }

    // 5.2 Exclusão de projeto alheio: B tenta excluir A -> 404 e projeto/peças intactos
    const crossDeleteProj = await fetch(`${base}/projects/${projA.id}`, {
      method: 'DELETE',
      headers: { Authorization: headersB.Authorization },
    });
    assert.equal(crossDeleteProj.status, 404);

    const partsAfterDelProjAttempt = (await (
      await fetch(`${base}/projects/${projA.id}/parts`, {
        headers: { Authorization: headersA.Authorization },
      })
    ).json()) as { id: number; name: string }[];
    assert.equal(partsAfterDelProjAttempt.length, 1);
    assert.equal(partsAfterDelProjAttempt[0]?.id, partA.id);

    // 5.3 Atualização de peça alheia: B tenta alterar peça A -> 404 e peça intacta
    const crossUpdatePart = await fetch(`${base}/parts/${partA.id}`, {
      method: 'PUT',
      headers: headersB,
      body: JSON.stringify({ name: 'Peça Hackeada', projectId: projB.id }),
    });
    assert.equal(crossUpdatePart.status, 404);

    const partsAfterCrossPartPut = (await (
      await fetch(`${base}/projects/${projA.id}/parts`, {
        headers: { Authorization: headersA.Authorization },
      })
    ).json()) as { id: number; partNumber: string; name: string; quantity: number; projectId: number }[];
    assert.equal(partsAfterCrossPartPut[0]?.partNumber, 'PA-100');
    assert.equal(partsAfterCrossPartPut[0]?.name, 'Tubo Original A');
    assert.equal(partsAfterCrossPartPut[0]?.quantity, 2);
    assert.equal(partsAfterCrossPartPut[0]?.projectId, projA.id);

    // projectId / project_id diferente do projeto real -> 400 e peça intacta
    for (const badProjectPayload of [
      { projectId: projB.id, name: 'Mover' },
      { project_id: projB.id, name: 'Mover' },
      { projectId: projA.id, project_id: projB.id, name: 'Ambíguo' },
      { projectId: 'invalido', name: 'Inválido' },
    ]) {
      const r = await fetch(`${base}/parts/${partA.id}`, {
        method: 'PUT',
        headers: headersA,
        body: JSON.stringify(badProjectPayload),
      });
      assert.equal(r.status, 400);
    }

    // Validação de partNumber, name e quantity em PUT /parts/:id -> 400 (nunca 500)
    for (const invalidPartBody of [
      { partNumber: '' },
      { partNumber: '   ' },
      { name: '' },
      { name: '   ' },
      { quantity: 0 },
      { quantity: -3 },
      { quantity: 1.5 },
      { quantity: 'abc' },
    ]) {
      const r = await fetch(`${base}/parts/${partA.id}`, {
        method: 'PUT',
        headers: headersA,
        body: JSON.stringify(invalidPartBody),
      });
      assert.equal(r.status, 400);
    }

    // projectId igual ao projeto real + tentativa de spoof de user_id/project_id -> 200 sem alteração de posse/vínculo
    const validPartUpdate = await fetch(`${base}/parts/${partA.id}`, {
      method: 'PUT',
      headers: headersA,
      body: JSON.stringify({
        id: 88888,
        projectId: projA.id,
        project_id: projA.id,
        user_id: USER_B.id,
        userId: USER_B.id,
        partNumber: '  PA-100-REV  ',
        name: '  Tubo Original A Rev  ',
        quantity: 3,
      }),
    });
    assert.equal(validPartUpdate.status, 200);
    const updatedPartJson = (await validPartUpdate.json()) as {
      id: number;
      projectId: number;
      partNumber: string;
      name: string;
      quantity: number;
    };
    assert.equal(updatedPartJson.id, partA.id);
    assert.equal(updatedPartJson.projectId, projA.id);
    assert.equal(updatedPartJson.partNumber, 'PA-100-REV');
    assert.equal(updatedPartJson.name, 'Tubo Original A Rev');
    assert.equal(updatedPartJson.quantity, 3);
    assert.equal(
      db.tables.projects.rows.find((r) => Number(r.id) === projA.id)?.user_id,
      USER_A.id,
    );

    // 5.4 Exclusão de peça alheia: B tenta excluir peça A -> 404, peça intacta, sem efeito colateral em pranchas/BOM
    const crossDeletePart = await fetch(`${base}/parts/${partA.id}`, {
      method: 'DELETE',
      headers: { Authorization: headersB.Authorization },
    });
    assert.equal(crossDeletePart.status, 404);

    const [partsIntact, sheetsIntact, bomIntact] = await Promise.all([
      fetch(`${base}/projects/${projA.id}/parts`, {
        headers: { Authorization: headersA.Authorization },
      }).then((r) => r.json() as Promise<{ id: number }[]>),
      fetch(`${base}/projects/${projA.id}/sheets`, {
        headers: { Authorization: headersA.Authorization },
      }).then((r) => r.json() as Promise<{ partIds: number[] }[]>),
      fetch(`${base}/projects/${projA.id}/bom`, {
        headers: { Authorization: headersA.Authorization },
      }).then((r) => r.json() as Promise<{ partId: number | null }[]>),
    ]);
    assert.equal(partsIntact.length, 1);
    assert.equal(partsIntact[0]?.id, partA.id);
    assert.deepEqual(sheetsIntact[0]?.partIds, [partA.id]);
    assert.equal(bomIntact[0]?.partId, partA.id);

    // 5.5 Manipulação de identificadores na URL em rotas de atualização e exclusão -> 400
    for (const invalidId of ['0', '-1', '1.5', 'abc', '1,id.neq.0']) {
      const encoded = encodeURIComponent(invalidId);
      assert.equal(
        (
          await fetch(`${base}/projects/${encoded}`, {
            method: 'PUT',
            headers: headersA,
            body: JSON.stringify({ name: 'Teste' }),
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await fetch(`${base}/projects/${encoded}`, {
            method: 'DELETE',
            headers: { Authorization: headersA.Authorization },
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await fetch(`${base}/parts/${encoded}`, {
            method: 'PUT',
            headers: headersA,
            body: JSON.stringify({ name: 'Teste' }),
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await fetch(`${base}/parts/${encoded}`, {
            method: 'DELETE',
            headers: { Authorization: headersA.Authorization },
          })
        ).status,
        400,
      );
    }
  } finally {
    server.close();
  }
});

test('API Concorrência e Cliente Por Requisição: requisições simultâneas não vazam contexto nem usam service_role', async () => {
  // Servidor HTTP efêmero simulando Supabase Auth (/auth/v1/user) e PostgREST (/rest/v1/*)
  // para validar o fluxo real sem mocks de createRequestServices.
  const recordedAuthHeaders: { path: string; apikey: string | undefined; authorization: string | undefined }[] = [];

  const mockSupabaseServer = http.createServer((req, res) => {
    const url = req.url ?? '';
    const apikey = typeof req.headers.apikey === 'string' ? req.headers.apikey : undefined;
    const authorization =
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;

    recordedAuthHeaders.push({ path: url, apikey, authorization });

    if (url.startsWith('/auth/v1/user')) {
      if (authorization === 'Bearer jwt-user-a') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: USER_A.id, email: USER_A.email, role: 'authenticated' }));
        return;
      }
      if (authorization === 'Bearer jwt-user-b') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: USER_B.id, email: USER_B.email, role: 'authenticated' }));
        return;
      }
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'invalid token' }));
      return;
    }

    if (url.startsWith('/rest/v1/projects')) {
      // Simula delay diferente para forçar interleaving concorrente
      const isA = authorization === 'Bearer jwt-user-a';
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify([
            {
              id: isA ? 101 : 202,
              code: isA ? 'ONLY-A' : 'ONLY-B',
              name: isA ? 'Projeto Exclusivo A' : 'Projeto Exclusivo B',
              client: '',
              description: '',
              status: 'em_elaboracao',
              created_at: '2026-12-14T00:00:00.000Z',
              updated_at: '2026-12-14T00:00:00.000Z',
            },
          ]),
        );
      }, isA ? 25 : 5);
      return;
    }

    if (url.startsWith('/rest/v1/parts')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([]));
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify([]));
  });

  await new Promise<void>((resolve) => mockSupabaseServer.listen(0, '127.0.0.1', () => resolve()));
  const sbAddr = mockSupabaseServer.address();
  assert.ok(sbAddr && typeof sbAddr === 'object');

  const prevUrl = process.env.SUPABASE_URL;
  const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevAnon = process.env.SUPABASE_ANON_KEY;

  process.env.SUPABASE_URL = `http://127.0.0.1:${sbAddr.port}`;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'secret-service-role-key-for-auth-verify-only';
  process.env.SUPABASE_ANON_KEY = 'public-anon-key-for-user-rls';
  resetSupabaseClient();

  const app = createApiApp({ mountRoot: false });
  const apiServer = app.listen(0);
  const apiAddr = apiServer.address();
  assert.ok(apiAddr && typeof apiAddr === 'object');
  const base = `http://127.0.0.1:${apiAddr.port}/api`;

  try {
    const requests = Array.from({ length: 10 }, (_, idx) => {
      const isA = idx % 2 === 0;
      const token = isA ? 'jwt-user-a' : 'jwt-user-b';
      const expectedCode = isA ? 'ONLY-A' : 'ONLY-B';
      return fetch(`${base}/projects`, {
        headers: { Authorization: `Bearer ${token}` },
      }).then(async (r) => ({
        status: r.status,
        expectedCode,
        data: (await r.json()) as { code: string }[],
      }));
    });

    const results = await Promise.all(requests);
    for (const item of results) {
      assert.equal(item.status, 200);
      assert.equal(item.data.length, 1);
      assert.equal(item.data[0].code, item.expectedCode);
    }

    // Confirma que PostgREST (/rest/v1/*) recebeu APENAS anon key + JWT do usuário, nunca service_role
    const restCalls = recordedAuthHeaders.filter((h) => h.path.startsWith('/rest/v1/'));
    assert.ok(restCalls.length >= 20);
    for (const call of restCalls) {
      assert.equal(call.apikey, 'public-anon-key-for-user-rls');
      assert.notEqual(call.apikey, 'secret-service-role-key-for-auth-verify-only');
      assert.ok(
        call.authorization === 'Bearer jwt-user-a' || call.authorization === 'Bearer jwt-user-b',
      );
      assert.ok(!call.authorization?.includes('secret-service-role'));
    }
  } finally {
    apiServer.close();
    mockSupabaseServer.close();
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
    if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = prevAnon;
    resetSupabaseClient();
  }
});

test('API sem credenciais Supabase: /health retorna configured=false, sem token retorna 401 e com token retorna 503 CONFIG_MISSING', async () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevAnon = process.env.SUPABASE_ANON_KEY;
  const prevPub = process.env.SUPABASE_PUBLISHABLE_KEY;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_PUBLISHABLE_KEY;
  resetSupabaseClient();

  const app = createApiApp({ mountRoot: false });
  const server = app.listen(0);
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}/api`;

  try {
    const healthRes = await fetch(`${base}/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as {
      database: { configured: boolean; connected: boolean; errorCode?: string };
    };
    assert.equal(health.database.configured, false);
    assert.equal(health.database.connected, false);
    assert.equal(health.database.errorCode, 'CONFIG_MISSING');

    const noTokenRes = await fetch(`${base}/dashboard`);
    assert.equal(noTokenRes.status, 401);

    const dashRes = await fetch(`${base}/dashboard`, {
      headers: { Authorization: 'Bearer some-jwt-token' },
    });
    assert.equal(dashRes.status, 503);
    const body = (await dashRes.json()) as { code: string };
    assert.equal(body.code, 'CONFIG_MISSING');
  } finally {
    server.close();
    if (prevUrl !== undefined) process.env.SUPABASE_URL = prevUrl;
    if (prevKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    if (prevAnon !== undefined) process.env.SUPABASE_ANON_KEY = prevAnon;
    if (prevPub !== undefined) process.env.SUPABASE_PUBLISHABLE_KEY = prevPub;
    resetSupabaseClient();
  }
});

test('API CORS: política restritiva (origem autorizada, não autorizada, ausência de Origin, múltiplas origens, preflight e produção sem CORS_ORIGIN)', async () => {
  const prevCorsOrigin = process.env.CORS_ORIGIN;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevNetlify = process.env.NETLIFY;
  const prevContext = process.env.CONTEXT;

  const db = new InMemorySupabaseDatabase();
  const { verifyAccessToken, createRequestServices } = createTestAuthHarness(db);
  const app = createApiApp({
    mountRoot: false,
    verifyAccessToken,
    createRequestServices,
    healthCheck: async () => ({ configured: true, connected: true }),
  });

  const server = app.listen(0);
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}/api`;

  try {
    // 1. Múltiplas origens autorizadas e normalização de barra final
    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGIN = 'https://usuario.github.io/, https://app.escapecad.com';

    const allowedRes1 = await fetch(`${base}/health`, {
      headers: { Origin: 'https://usuario.github.io' },
    });
    assert.equal(allowedRes1.status, 200);
    assert.equal(allowedRes1.headers.get('access-control-allow-origin'), 'https://usuario.github.io');
    assert.equal(allowedRes1.headers.get('vary'), 'Origin');

    const allowedRes2 = await fetch(`${base}/health`, {
      headers: { Origin: 'https://app.escapecad.com' },
    });
    assert.equal(allowedRes2.status, 200);
    assert.equal(allowedRes2.headers.get('access-control-allow-origin'), 'https://app.escapecad.com');
    assert.equal(allowedRes2.headers.get('vary'), 'Origin');

    // 2. Origem não autorizada: NÃO devolve Access-Control-Allow-Origin e NÃO substitui por allowed[0]
    const deniedRes = await fetch(`${base}/health`, {
      headers: { Origin: 'https://malicioso.example.com' },
    });
    assert.equal(deniedRes.status, 200);
    assert.equal(deniedRes.headers.get('access-control-allow-origin'), null);
    assert.equal(deniedRes.headers.get('vary'), 'Origin');

    // 3. Ausência de Origin: NÃO devolve Access-Control-Allow-Origin e não bloqueia execução (CORS != Auth)
    const noOriginHealth = await fetch(`${base}/health`);
    assert.equal(noOriginHealth.status, 200);
    assert.equal(noOriginHealth.headers.get('access-control-allow-origin'), null);

    const noOriginNoToken = await fetch(`${base}/projects`);
    assert.equal(noOriginNoToken.status, 401);
    assert.equal(noOriginNoToken.headers.get('access-control-allow-origin'), null);

    // Origem autorizada sem JWT continua recebendo 401 (CORS nunca substitui autenticação)
    const allowedOriginNoToken = await fetch(`${base}/projects`, {
      headers: { Origin: 'https://usuario.github.io' },
    });
    assert.equal(allowedOriginNoToken.status, 401);
    assert.equal(
      allowedOriginNoToken.headers.get('access-control-allow-origin'),
      'https://usuario.github.io',
    );

    // 4. Preflight OPTIONS: autorizada recebe cabeçalhos CORS; não autorizada não recebe Allow-Origin
    const preflightAllowed = await fetch(`${base}/projects`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://app.escapecad.com' },
    });
    assert.equal(preflightAllowed.status, 204);
    assert.equal(
      preflightAllowed.headers.get('access-control-allow-origin'),
      'https://app.escapecad.com',
    );
    assert.ok(preflightAllowed.headers.get('access-control-allow-methods')?.includes('DELETE'));
    assert.ok(preflightAllowed.headers.get('access-control-allow-headers')?.includes('Authorization'));

    const preflightDenied = await fetch(`${base}/projects`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://invasor.example.com' },
    });
    assert.equal(preflightDenied.status, 204);
    assert.equal(preflightDenied.headers.get('access-control-allow-origin'), null);

    // 5. Produção sem CORS_ORIGIN ou com wildcard '*': não libera Access-Control-Allow-Origin
    delete process.env.CORS_ORIGIN;
    const prodUnset = await fetch(`${base}/health`, {
      headers: { Origin: 'https://usuario.github.io' },
    });
    assert.equal(prodUnset.status, 200);
    assert.equal(prodUnset.headers.get('access-control-allow-origin'), null);

    process.env.CORS_ORIGIN = '*';
    const prodWildcard = await fetch(`${base}/health`, {
      headers: { Origin: 'https://usuario.github.io' },
    });
    assert.equal(prodWildcard.status, 200);
    assert.equal(prodWildcard.headers.get('access-control-allow-origin'), null);

    // 6. Desenvolvimento sem CORS_ORIGIN preserva funcionamento local com Origin
    process.env.NODE_ENV = 'development';
    delete process.env.CORS_ORIGIN;
    const devOrigin = await fetch(`${base}/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(devOrigin.status, 200);
    assert.equal(devOrigin.headers.get('access-control-allow-origin'), '*');
  } finally {
    server.close();
    if (prevCorsOrigin === undefined) delete process.env.CORS_ORIGIN;
    else process.env.CORS_ORIGIN = prevCorsOrigin;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevNetlify === undefined) delete process.env.NETLIFY;
    else process.env.NETLIFY = prevNetlify;
    if (prevContext === undefined) delete process.env.CONTEXT;
    else process.env.CONTEXT = prevContext;
  }
});

test('API /health: valida sb_publishable_ em /auth/v1/health e sb_secret_/service_role em /auth/v1/settings com failedCheck (public_key vs admin_key)', async () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevAnon = process.env.SUPABASE_ANON_KEY;
  const prevPub = process.env.SUPABASE_PUBLISHABLE_KEY;

  const VALID_PUBLISHABLE = 'sb_publishable_test_public_key_001';
  const VALID_SECRET = 'sb_secret_test_admin_key_002';
  const VALID_LEGACY_ANON = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.sig';
  const VALID_LEGACY_SERVICE = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig';

  type ProbeMode =
    | 'ok'
    | 'public_401'
    | 'public_403'
    | 'public_down'
    | 'public_html'
    | 'public_socket_drop'
    | 'public_timeout'
    | 'admin_401'
    | 'admin_403'
    | 'admin_down'
    | 'admin_html'
    | 'admin_socket_drop'
    | 'admin_timeout';

  let mode: ProbeMode = 'ok';
  const probedRequests: Array<{
    path: string;
    apikey?: string;
    authorization?: string;
  }> = [];
  const pendingTimers = new Set<ReturnType<typeof setTimeout>>();

  const mockSupabaseServer = http.createServer((req, res) => {
    const reqUrl = req.url ?? '';
    const apikey = typeof req.headers.apikey === 'string' ? req.headers.apikey : undefined;
    const authorization =
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
    probedRequests.push({ path: reqUrl, apikey, authorization });

    // O endpoint /rest/v1/ NÃO aceita sb_publishable_ no Supabase e NÃO deve ser usado em /health
    if (reqUrl === '/rest/v1/' || reqUrl === '/rest/v1') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Forbidden: publishable key cannot access OpenAPI root' }));
      return;
    }

    if (reqUrl === '/auth/v1/health') {
      if (mode === 'public_timeout') {
        const timer = setTimeout(() => {
          pendingTimers.delete(timer);
          if (!res.destroyed && !res.writableEnded) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ name: 'GoTrue' }));
          }
        }, 500);
        pendingTimers.add(timer);
        res.on('close', () => {
          clearTimeout(timer);
          pendingTimers.delete(timer);
        });
        return;
      }
      if (mode === 'public_socket_drop') {
        req.socket.destroy();
        return;
      }
      const isAllowedPublicKey = apikey === VALID_PUBLISHABLE || apikey === VALID_LEGACY_ANON;
      if (mode === 'public_401' || mode === 'public_403' || !isAllowedPublicKey) {
        res.writeHead(mode === 'public_403' ? 403 : 401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Invalid publishable API key sb_secret_leak' }));
        return;
      }
      if (mode === 'public_down') {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Auth health unavailable' }));
        return;
      }
      if (mode === 'public_html') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html>proxy error</html>');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ version: 'v2.170.0', name: 'GoTrue', description: 'GoTrue API' }));
      return;
    }

    if (reqUrl === '/auth/v1/settings') {
      if (mode === 'admin_timeout') {
        const timer = setTimeout(() => {
          pendingTimers.delete(timer);
          if (!res.destroyed && !res.writableEnded) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ disable_signup: false }));
          }
        }, 500);
        pendingTimers.add(timer);
        res.on('close', () => {
          clearTimeout(timer);
          pendingTimers.delete(timer);
        });
        return;
      }
      if (mode === 'admin_socket_drop') {
        req.socket.destroy();
        return;
      }
      const isAllowedAdminKey = apikey === VALID_SECRET || apikey === VALID_LEGACY_SERVICE;
      if (mode === 'admin_401' || mode === 'admin_403' || !isAllowedAdminKey) {
        res.writeHead(mode === 'admin_403' ? 403 : 401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Invalid API key' }));
        return;
      }
      if (mode === 'admin_down') {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Auth settings unavailable' }));
        return;
      }
      if (mode === 'admin_html') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html>auth proxy error</html>');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ disable_signup: false }));
      return;
    }

    // Qualquer tentativa de consultar tabelas de domínio em /health deve falhar explicitamente
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: `Unexpected query path: ${reqUrl}` }));
  });

  await new Promise<void>((resolve) => mockSupabaseServer.listen(0, '127.0.0.1', () => resolve()));
  const sbAddr = mockSupabaseServer.address();
  assert.ok(sbAddr && typeof sbAddr === 'object');

  const app = createApiApp({ mountRoot: false });
  const apiServer = app.listen(0);
  const apiAddr = apiServer.address();
  assert.ok(apiAddr && typeof apiAddr === 'object');
  const base = `http://127.0.0.1:${apiAddr.port}/api`;

  const timeoutApp = createApiApp({
    mountRoot: false,
    healthCheck: () => checkSupabaseHealth({ timeoutMs: 30 }),
  });
  const timeoutServer = timeoutApp.listen(0);
  const timeoutAddr = timeoutServer.address();
  assert.ok(timeoutAddr && typeof timeoutAddr === 'object');
  const timeoutBase = `http://127.0.0.1:${timeoutAddr.port}/api`;

  const assertNoSensitiveLeak = (rawText: string) => {
    assert.ok(!rawText.includes('127.0.0.1'));
    assert.ok(!rawText.includes('sb_publishable_'));
    assert.ok(!rawText.includes('sb_secret_'));
    assert.ok(!rawText.includes('eyJ'));
    assert.ok(!rawText.includes('Bearer'));
    assert.ok(!rawText.includes('Invalid API key'));
    assert.ok(!rawText.includes('Invalid publishable'));
    assert.ok(!rawText.includes('Auth health unavailable'));
    assert.ok(!rawText.includes('Auth settings unavailable'));
    assert.ok(!rawText.includes('SELECT'));
    assert.ok(!rawText.includes('Error:'));
    assert.ok(!rawText.includes('apikey'));
  };

  try {
    // 1. Configuração ausente (todas ou parciais) -> CONFIG_MISSING sem failedCheck
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
    resetSupabaseClient();

    const missingRes = await fetch(`${base}/health`);
    assert.equal(missingRes.status, 200);
    const missingText = await missingRes.text();
    assertNoSensitiveLeak(missingText);
    const missingBody = JSON.parse(missingText) as { database: Record<string, unknown> };
    assert.deepEqual(missingBody, {
      status: 'ok',
      database: { provider: 'supabase', configured: false, connected: false, errorCode: 'CONFIG_MISSING' },
    });
    assert.equal('failedCheck' in missingBody.database, false);

    // 2. SUPABASE_URL inválida mesmo com variáveis preenchidas -> CONFIG_MISSING sem failedCheck
    process.env.SUPABASE_URL = 'not-a-valid-url';
    process.env.SUPABASE_ANON_KEY = VALID_PUBLISHABLE;
    process.env.SUPABASE_SERVICE_ROLE_KEY = VALID_SECRET;
    resetSupabaseClient();

    const invalidUrlRes = await fetch(`${base}/health`);
    assert.equal(invalidUrlRes.status, 200);
    const invalidUrlText = await invalidUrlRes.text();
    assertNoSensitiveLeak(invalidUrlText);
    const invalidUrlBody = JSON.parse(invalidUrlText) as { database: Record<string, unknown> };
    assert.deepEqual(invalidUrlBody, {
      status: 'ok',
      database: { provider: 'supabase', configured: true, connected: false, errorCode: 'CONFIG_MISSING' },
    });
    assert.equal('failedCheck' in invalidUrlBody.database, false);

    // 3. Sucesso completo com novas chaves sb_publishable_ e sb_secret_
    process.env.SUPABASE_URL = `http://127.0.0.1:${sbAddr.port}`;
    process.env.SUPABASE_ANON_KEY = VALID_PUBLISHABLE;
    process.env.SUPABASE_SERVICE_ROLE_KEY = VALID_SECRET;
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
    resetSupabaseClient();
    probedRequests.length = 0;

    mode = 'ok';
    const okRes = await fetch(`${base}/health`);
    assert.equal(okRes.status, 200);
    const okText = await okRes.text();
    assertNoSensitiveLeak(okText);
    const okBody = JSON.parse(okText) as { database: Record<string, unknown> };
    assert.deepEqual(okBody, {
      status: 'ok',
      database: { provider: 'supabase', configured: true, connected: true },
    });
    assert.equal('errorCode' in okBody.database, false);
    assert.equal('failedCheck' in okBody.database, false);

    // Confirma endpoints, cabeçalhos e ausência de Authorization na etapa public_key e de chamadas a /rest/v1/
    assert.deepEqual(
      probedRequests.map((r) => r.path),
      ['/auth/v1/health', '/auth/v1/settings'],
    );
    assert.equal(probedRequests[0]?.apikey, VALID_PUBLISHABLE);
    assert.equal(probedRequests[0]?.authorization, undefined);
    assert.equal(probedRequests[1]?.apikey, VALID_SECRET);
    assert.ok(!probedRequests.some((r) => r.path.startsWith('/rest/v1')));
    assert.ok(!probedRequests.some((r) => r.path.includes('app_settings')));

    // 4. Compatibilidade também via SUPABASE_PUBLISHABLE_KEY + chave service_role legada (JWT)
    delete process.env.SUPABASE_ANON_KEY;
    process.env.SUPABASE_PUBLISHABLE_KEY = VALID_PUBLISHABLE;
    process.env.SUPABASE_SERVICE_ROLE_KEY = VALID_LEGACY_SERVICE;
    resetSupabaseClient();
    probedRequests.length = 0;

    const legacyComboRes = await fetch(`${base}/health`);
    assert.equal(legacyComboRes.status, 200);
    assert.deepEqual(await legacyComboRes.json(), {
      status: 'ok',
      database: { provider: 'supabase', configured: true, connected: true },
    });
    assert.equal(probedRequests[0]?.path, '/auth/v1/health');
    assert.equal(probedRequests[0]?.apikey, VALID_PUBLISHABLE);
    assert.equal(probedRequests[0]?.authorization, undefined);
    assert.equal(probedRequests[1]?.path, '/auth/v1/settings');
    assert.equal(probedRequests[1]?.apikey, VALID_LEGACY_SERVICE);

    // Restaura par sb_publishable_ + sb_secret_ para os cenários de falha
    process.env.SUPABASE_ANON_KEY = VALID_PUBLISHABLE;
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
    process.env.SUPABASE_SERVICE_ROLE_KEY = VALID_SECRET;
    resetSupabaseClient();

    // 5. Chave publicável inválida (401 e 403 em /auth/v1/health) -> AUTH_INVALID + failedCheck="public_key"
    for (const pubMode of ['public_401', 'public_403'] as const) {
      mode = pubMode;
      const res = await fetch(`${base}/health`);
      assert.equal(res.status, 200);
      const text = await res.text();
      assertNoSensitiveLeak(text);
      assert.deepEqual(JSON.parse(text), {
        status: 'ok',
        database: {
          provider: 'supabase',
          configured: true,
          connected: false,
          errorCode: 'AUTH_INVALID',
          failedCheck: 'public_key',
        },
      });
    }

    mode = 'ok';
    process.env.SUPABASE_ANON_KEY = 'sb_publishable_invalid_rejected';
    const invalidPubKeyRes = await fetch(`${base}/health`);
    assert.equal(invalidPubKeyRes.status, 200);
    const invalidPubKeyText = await invalidPubKeyRes.text();
    assertNoSensitiveLeak(invalidPubKeyText);
    assert.deepEqual(JSON.parse(invalidPubKeyText), {
      status: 'ok',
      database: {
        provider: 'supabase',
        configured: true,
        connected: false,
        errorCode: 'AUTH_INVALID',
        failedCheck: 'public_key',
      },
    });
    process.env.SUPABASE_ANON_KEY = VALID_PUBLISHABLE;

    // 6. Chave administrativa inválida (401 e 403 em /auth/v1/settings) -> AUTH_INVALID + failedCheck="admin_key"
    for (const adminMode of ['admin_401', 'admin_403'] as const) {
      mode = adminMode;
      const res = await fetch(`${base}/health`);
      assert.equal(res.status, 200);
      const text = await res.text();
      assertNoSensitiveLeak(text);
      assert.deepEqual(JSON.parse(text), {
        status: 'ok',
        database: {
          provider: 'supabase',
          configured: true,
          connected: false,
          errorCode: 'AUTH_INVALID',
          failedCheck: 'admin_key',
        },
      });
    }

    mode = 'ok';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_invalid_rejected';
    const invalidAdminKeyRes = await fetch(`${base}/health`);
    assert.equal(invalidAdminKeyRes.status, 200);
    const invalidAdminKeyText = await invalidAdminKeyRes.text();
    assertNoSensitiveLeak(invalidAdminKeyText);
    assert.deepEqual(JSON.parse(invalidAdminKeyText), {
      status: 'ok',
      database: {
        provider: 'supabase',
        configured: true,
        connected: false,
        errorCode: 'AUTH_INVALID',
        failedCheck: 'admin_key',
      },
    });
    process.env.SUPABASE_SERVICE_ROLE_KEY = VALID_SECRET;

    // 7. Falha de conexão na etapa admin_key (503, HTML inesperado e socket drop) -> CONNECTION_ERROR + failedCheck="admin_key"
    for (const adminConnMode of ['admin_down', 'admin_html', 'admin_socket_drop'] as const) {
      mode = adminConnMode;
      const res = await fetch(`${base}/health`);
      assert.equal(res.status, 200);
      const text = await res.text();
      assertNoSensitiveLeak(text);
      assert.deepEqual(JSON.parse(text), {
        status: 'ok',
        database: {
          provider: 'supabase',
          configured: true,
          connected: false,
          errorCode: 'CONNECTION_ERROR',
          failedCheck: 'admin_key',
        },
      });
    }

    // 8. Timeout em cada etapa -> TIMEOUT + failedCheck correspondente
    mode = 'public_timeout';
    const pubTimeoutRes = await fetch(`${timeoutBase}/health`);
    assert.equal(pubTimeoutRes.status, 200);
    const pubTimeoutText = await pubTimeoutRes.text();
    assertNoSensitiveLeak(pubTimeoutText);
    assert.deepEqual(JSON.parse(pubTimeoutText), {
      status: 'ok',
      database: {
        provider: 'supabase',
        configured: true,
        connected: false,
        errorCode: 'TIMEOUT',
        failedCheck: 'public_key',
      },
    });

    mode = 'admin_timeout';
    const adminTimeoutRes = await fetch(`${timeoutBase}/health`);
    assert.equal(adminTimeoutRes.status, 200);
    const adminTimeoutText = await adminTimeoutRes.text();
    assertNoSensitiveLeak(adminTimeoutText);
    assert.deepEqual(JSON.parse(adminTimeoutText), {
      status: 'ok',
      database: {
        provider: 'supabase',
        configured: true,
        connected: false,
        errorCode: 'TIMEOUT',
        failedCheck: 'admin_key',
      },
    });

    // 9. Falha de conexão na etapa public_key (503, HTML inesperado, socket drop e porta fechada) -> CONNECTION_ERROR + failedCheck="public_key"
    for (const pubConnMode of ['public_down', 'public_html', 'public_socket_drop'] as const) {
      mode = pubConnMode;
      const res = await fetch(`${base}/health`);
      assert.equal(res.status, 200);
      const text = await res.text();
      assertNoSensitiveLeak(text);
      assert.deepEqual(JSON.parse(text), {
        status: 'ok',
        database: {
          provider: 'supabase',
          configured: true,
          connected: false,
          errorCode: 'CONNECTION_ERROR',
          failedCheck: 'public_key',
        },
      });
    }

    await new Promise<void>((resolve) => mockSupabaseServer.close(() => resolve()));
    const netFailRes = await fetch(`${base}/health`);
    assert.equal(netFailRes.status, 200);
    const netFailText = await netFailRes.text();
    assertNoSensitiveLeak(netFailText);
    assert.deepEqual(JSON.parse(netFailText), {
      status: 'ok',
      database: {
        provider: 'supabase',
        configured: true,
        connected: false,
        errorCode: 'CONNECTION_ERROR',
        failedCheck: 'public_key',
      },
    });
  } finally {
    for (const timer of pendingTimers) {
      clearTimeout(timer);
    }
    pendingTimers.clear();
    apiServer.close();
    timeoutServer.close();
    if (mockSupabaseServer.listening) {
      mockSupabaseServer.close();
    }
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
    if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = prevAnon;
    if (prevPub === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
    else process.env.SUPABASE_PUBLISHABLE_KEY = prevPub;
    resetSupabaseClient();
  }
});

test('API /health: omite errorCode e failedCheck quando connected=true e sanitiza valores não controlados em falha', async () => {
  const connectedWithExtraApp = createApiApp({
    mountRoot: false,
    healthCheck: async () => ({
      configured: true,
      connected: true,
      errorCode: 'SHOULD_NEVER_APPEAR',
      failedCheck: 'admin_key',
    }),
  });
  const s1 = connectedWithExtraApp.listen(0);
  const a1 = s1.address();
  assert.ok(a1 && typeof a1 === 'object');

  const rawLeakApp = createApiApp({
    mountRoot: false,
    healthCheck: async () => ({
      configured: true,
      connected: false,
      errorCode: 'https://secret.supabase.co eyJhbGciOiJIUzI1NiJ9',
      failedCheck: 'rest',
    }),
  });
  const s2 = rawLeakApp.listen(0);
  const a2 = s2.address();
  assert.ok(a2 && typeof a2 === 'object');

  try {
    const r1 = await fetch(`http://127.0.0.1:${a1.port}/api/health`);
    assert.equal(r1.status, 200);
    const b1 = (await r1.json()) as { database: Record<string, unknown> };
    assert.deepEqual(b1, {
      status: 'ok',
      database: { provider: 'supabase', configured: true, connected: true },
    });
    assert.equal('errorCode' in b1.database, false);
    assert.equal('failedCheck' in b1.database, false);

    const r2 = await fetch(`http://127.0.0.1:${a2.port}/api/health`);
    assert.equal(r2.status, 200);
    const t2 = await r2.text();
    assert.ok(!t2.includes('secret.supabase.co'));
    assert.ok(!t2.includes('eyJ'));
    assert.ok(!t2.includes('rest'));
    const b2 = JSON.parse(t2) as { database: Record<string, unknown> };
    assert.deepEqual(b2, {
      status: 'ok',
      database: {
        provider: 'supabase',
        configured: true,
        connected: false,
        errorCode: 'CONNECTION_ERROR',
      },
    });
    assert.equal('failedCheck' in b2.database, false);
  } finally {
    s1.close();
    s2.close();
  }
});
