import test from 'node:test';
import assert from 'node:assert/strict';
import { api, ApiError, configureApiAuth, resetApiAuthForTests } from './client.ts';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('api.getHealth não envia Authorization mesmo com token ativo', async () => {
  const originalFetch = globalThis.fetch;
  let capturedHeaders: Record<string, string> = {};

  configureApiAuth({
    getAccessToken: async () => 'jwt-ativo-123',
    refreshAccessToken: async () => 'jwt-novo-456',
  });

  globalThis.fetch = (async (_input, init) => {
    capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
    return jsonResponse(200, {
      status: 'ok',
      database: { provider: 'supabase', configured: true, connected: true },
    });
  }) as typeof fetch;

  try {
    const res = await api.getHealth();
    assert.equal(res.status, 'ok');
    assert.equal(capturedHeaders.Authorization, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    resetApiAuthForTests();
  }
});

test('rotas protegidas enviam Bearer token e executam refresh único após 401', async () => {
  const originalFetch = globalThis.fetch;
  const authHeadersSeen: Array<string | undefined> = [];
  let refreshCount = 0;
  let expiredCalled = 0;

  configureApiAuth({
    getAccessToken: async () => 'token-antigo',
    refreshAccessToken: async () => {
      refreshCount += 1;
      return 'token-renovado';
    },
    onSessionExpired: async () => {
      expiredCalled += 1;
    },
  });

  globalThis.fetch = (async (_input, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    authHeadersSeen.push(headers.Authorization);
    if (authHeadersSeen.length === 1) {
      return jsonResponse(401, { code: 'UNAUTHORIZED', message: 'Token expirado.' });
    }
    return jsonResponse(200, {
      totalProjects: 1,
      totalParts: 2,
      totalSheets: 0,
      recentProjects: [],
    });
  }) as typeof fetch;

  try {
    const dashboard = await api.getDashboard();
    assert.equal(dashboard.totalProjects, 1);
    assert.equal(refreshCount, 1);
    assert.equal(expiredCalled, 0);
    assert.deepEqual(authHeadersSeen, ['Bearer token-antigo', 'Bearer token-renovado']);
  } finally {
    globalThis.fetch = originalFetch;
    resetApiAuthForTests();
  }
});

test('api não entra em loop de refresh quando retry continua retornando 401', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  let refreshCalls = 0;
  let expiredMessage = '';

  configureApiAuth({
    getAccessToken: async () => 'token-1',
    refreshAccessToken: async () => {
      refreshCalls += 1;
      return 'token-2';
    },
    onSessionExpired: async (msg) => {
      expiredMessage = msg ?? '';
    },
  });

  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return jsonResponse(401, { code: 'UNAUTHORIZED', message: 'Token inválido.' });
  }) as typeof fetch;

  try {
    await assert.rejects(
      () => api.listProjects(),
      (err: unknown) => err instanceof ApiError && err.status === 401,
    );
    assert.equal(fetchCalls, 2);
    assert.equal(refreshCalls, 1);
    assert.match(expiredMessage, /expir/i);
  } finally {
    globalThis.fetch = originalFetch;
    resetApiAuthForTests();
  }
});

test('api trata 403, 404, 422, 503 e 504 de forma coerente sem encerrar sessão', async () => {
  const originalFetch = globalThis.fetch;
  let expiredCount = 0;
  let nextResponse = jsonResponse(403, { code: 'FORBIDDEN', message: 'Acesso negado.' });

  configureApiAuth({
    getAccessToken: async () => 'token-valido',
    refreshAccessToken: async () => 'token-valido',
    onSessionExpired: async () => {
      expiredCount += 1;
    },
  });

  globalThis.fetch = (async () => nextResponse) as typeof fetch;

  try {
    nextResponse = jsonResponse(403, { code: 'FORBIDDEN', message: 'Acesso negado.' });
    await assert.rejects(
      () => api.deleteBendPreset(1),
      (err: unknown) => err instanceof ApiError && err.status === 403 && /negado/i.test(err.message),
    );

    nextResponse = jsonResponse(404, { message: 'Projeto não encontrado.' });
    await assert.rejects(
      () => api.listParts(999),
      (err: unknown) => err instanceof ApiError && err.status === 404,
    );

    nextResponse = jsonResponse(422, {
      message: 'Parâmetros inválidos.',
      issues: [{ field: 'bendRadiusMm', message: 'Raio obrigatório' }],
    });
    await assert.rejects(
      () =>
        api.createProject({
          code: '',
          name: '',
          client: '',
          description: '',
          status: 'em_elaboracao',
        }),
      (err: unknown) =>
        err instanceof ApiError && err.status === 422 && Array.isArray(err.issues) && err.issues.length === 1,
    );

    nextResponse = jsonResponse(503, {});
    await assert.rejects(
      () => api.getSettings(),
      (err: unknown) => err instanceof ApiError && err.status === 503 && /indisponível/i.test(err.message),
    );

    nextResponse = jsonResponse(504, {});
    await assert.rejects(
      () => api.listMaterials(),
      (err: unknown) => err instanceof ApiError && err.status === 504 && /indisponível/i.test(err.message),
    );

    assert.equal(expiredCount, 0);
  } finally {
    globalThis.fetch = originalFetch;
    resetApiAuthForTests();
  }
});
