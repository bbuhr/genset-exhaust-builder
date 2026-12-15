import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { DEFAULT_APP_SETTINGS } from '@genset/contracts';
import App from './App.tsx';
import { resetApiAuthForTests } from './api/client.ts';
import { AuthProvider } from './auth/AuthContext.tsx';
import { flushPromises, mountTestElement, setInputValue } from './test-helpers/dom.ts';
import { createMockSupabaseAuthClient, makeSession } from './test-helpers/mockSupabase.ts';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('App bloqueia rotas privadas sem sessão, preserva destino após login, envia Bearer e limpa estado no logout', async () => {
  const harness = await mountTestElement(
    'https://bbuhr.github.io/genset-exhaust-builder/#/sheets',
  );
  const originalFetch = globalThis.fetch;
  const apiCalls: Array<{ url: string; authHeader: string | undefined }> = [];
  const mock = createMockSupabaseAuthClient({
    initialSession: null,
    signInResult: {
      session: makeSession({ email: 'eng@escapecad.test', accessToken: 'jwt-real-user-1' }),
    },
  });

  globalThis.fetch = (async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    apiCalls.push({ url, authHeader: headers.Authorization });

    if (url.endsWith('/api/projects')) {
      return jsonResponse(200, [
        {
          id: 10,
          code: 'PRJ-10',
          name: 'Escapamento Teste',
          client: 'Cliente A',
          description: '',
          status: 'em_elaboracao',
          partsCount: 0,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ]);
    }
    if (url.endsWith('/api/settings')) return jsonResponse(200, DEFAULT_APP_SETTINGS);
    if (url.endsWith('/api/library/materials')) return jsonResponse(200, []);
    if (url.endsWith('/api/library/bend-radii')) return jsonResponse(200, []);
    if (url.includes('/parts') || url.includes('/sheets') || url.includes('/bom')) {
      return jsonResponse(200, []);
    }
    return jsonResponse(200, {
      totalProjects: 1,
      totalParts: 0,
      totalSheets: 0,
      recentProjects: [],
    });
  }) as typeof fetch;

  try {
    await act(async () => {
      harness.root.render(
        <AuthProvider
          clientOverride={mock.client}
          originOverride="https://bbuhr.github.io"
          basePathOverride="/genset-exhaust-builder/"
        >
          <App />
        </AuthProvider>,
      );
    });
    await flushPromises();

    // Usuário não autenticado não acessa páginas nem dispara chamadas privadas
    assert.equal(apiCalls.length, 0);
    assert.match(harness.container.textContent ?? '', /Acessar Conta/);
    assert.doesNotMatch(harness.container.textContent ?? '', /Pranchas Técnicas/);

    // Login preserva destino #/sheets e envia JWT nas requisições protegidas
    const emailInput = harness.container.querySelector('#auth-login-email') as HTMLInputElement;
    const pwdInput = harness.container.querySelector('#auth-login-password') as HTMLInputElement;
    const form = harness.container.querySelector('form')!;
    await setInputValue(emailInput, 'eng@escapecad.test');
    await setInputValue(pwdInput, 'senha123');
    await act(async () => {
      form.dispatchEvent(new harness.dom.window.Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushPromises();

    assert.equal(harness.dom.window.location.hash, '#/sheets');
    assert.match(harness.container.textContent ?? '', /Pranchas Técnicas/);
    assert.match(harness.container.textContent ?? '', /eng@escapecad\.test/);
    assert.ok(apiCalls.length > 0);
    assert.ok(apiCalls.every((c) => c.authHeader === 'Bearer jwt-real-user-1'));

    // Logout bloqueia acesso imediatamente e redireciona para #/login
    const logoutBtn = harness.container.querySelector(
      'button[aria-label="Sair"]',
    ) as HTMLButtonElement;
    await act(async () => {
      logoutBtn.click();
    });
    await flushPromises();

    assert.equal(harness.dom.window.location.hash, '#/login');
    assert.match(harness.container.textContent ?? '', /Acessar Conta/);
    assert.doesNotMatch(harness.container.textContent ?? '', /Pranchas Técnicas/);
  } finally {
    globalThis.fetch = originalFetch;
    resetApiAuthForTests();
    await harness.cleanup();
  }
});

test('App redireciona para login com aviso quando API retorna 401 e refresh falha', async () => {
  const harness = await mountTestElement(
    'https://bbuhr.github.io/genset-exhaust-builder/#/dashboard',
  );
  const originalFetch = globalThis.fetch;
  const mock = createMockSupabaseAuthClient({
    initialSession: makeSession({ email: 'eng2@escapecad.test', accessToken: 'jwt-expirado' }),
    refreshResult: { session: null, error: { message: 'Invalid Refresh Token' } },
  });

  globalThis.fetch = (async () =>
    jsonResponse(401, { code: 'UNAUTHORIZED', message: 'Token expirado.' })) as typeof fetch;

  try {
    await act(async () => {
      harness.root.render(
        <AuthProvider clientOverride={mock.client}>
          <App />
        </AuthProvider>,
      );
    });
    await flushPromises();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

    assert.match(harness.container.textContent ?? '', /Acessar Conta/);
    assert.match(harness.container.textContent ?? '', /sessão expirou/i);
  } finally {
    globalThis.fetch = originalFetch;
    resetApiAuthForTests();
    await harness.cleanup();
  }
});
