import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { AuthProvider, useAuth, type AuthContextValue } from './AuthContext.tsx';
import { flushPromises, mountTestElement } from '../test-helpers/dom.ts';
import { createMockSupabaseAuthClient, makeSession } from '../test-helpers/mockSupabase.ts';

test('AuthProvider inicializa sem sessão e limpa listener no unmount', async () => {
  const harness = await mountTestElement();
  const mock = createMockSupabaseAuthClient({ initialSession: null });
  const authRef: { current: AuthContextValue | null } = { current: null };

  const Probe: React.FC = () => {
    const ctx = useAuth();
    authRef.current = ctx;
    return <div>{ctx.loading ? 'loading' : 'ready'}</div>;
  };

  try {
    await act(async () => {
      harness.root.render(
        <AuthProvider clientOverride={mock.client} wireApiAuth={false}>
          <Probe />
        </AuthProvider>,
      );
    });
    await flushPromises();

    assert.equal(authRef.current?.loading, false);
    assert.equal(authRef.current?.isAuthenticated, false);
    assert.equal(authRef.current?.user, null);
    assert.equal(mock.getListenerCount(), 1);
  } finally {
    await harness.cleanup();
  }

  assert.equal(mock.getListenerCount(), 0);
  assert.equal(mock.getUnsubscribeCount(), 1);
});

test('AuthProvider restaura sessão ativa, atualiza em TOKEN_REFRESHED e deduplica refresh concorrente', async () => {
  const harness = await mountTestElement();
  const initialSession = makeSession({ email: 'eng1@escapecad.test', accessToken: 'jwt-inicial' });
  const mock = createMockSupabaseAuthClient({ initialSession });
  const authRef: { current: AuthContextValue | null } = { current: null };

  const Probe: React.FC = () => {
    const ctx = useAuth();
    authRef.current = ctx;
    return <div>{ctx.user?.email ?? 'anon'}</div>;
  };

  try {
    await act(async () => {
      harness.root.render(
        <AuthProvider
          clientOverride={mock.client}
          originOverride="https://bbuhr.github.io"
          basePathOverride="/genset-exhaust-builder/"
          wireApiAuth={false}
        >
          <Probe />
        </AuthProvider>,
      );
    });
    await flushPromises();

    assert.equal(authRef.current?.isAuthenticated, true);
    assert.equal(authRef.current?.user?.email, 'eng1@escapecad.test');
    assert.equal(await authRef.current?.getAccessToken(), 'jwt-inicial');

    let tokens: Array<string | null> = [];
    await act(async () => {
      tokens = await Promise.all([
        authRef.current!.refreshAccessToken(),
        authRef.current!.refreshAccessToken(),
        authRef.current!.refreshAccessToken(),
      ]);
    });

    assert.equal(mock.getRefreshCallCount(), 1);
    assert.deepEqual(tokens, ['jwt-refreshed-1', 'jwt-refreshed-1', 'jwt-refreshed-1']);
    assert.equal(await authRef.current?.getAccessToken(), 'jwt-refreshed-1');

    await act(async () => {
      await authRef.current!.signUp('novo@escapecad.test', 'segredo123');
      await authRef.current!.resetPassword('novo@escapecad.test');
    });
    assert.equal(
      mock.getSignUpRedirectUrls()[0],
      'https://bbuhr.github.io/genset-exhaust-builder/',
    );
    assert.equal(
      mock.getResetRedirectUrls()[0],
      'https://bbuhr.github.io/genset-exhaust-builder/',
    );

    await act(async () => {
      await authRef.current!.signOut();
    });
    assert.equal(authRef.current?.isAuthenticated, false);
    assert.equal(authRef.current?.user, null);
    assert.equal(mock.getSignOutCalls().length, 1);
  } finally {
    await harness.cleanup();
  }
});

test('AuthProvider entra em modo de recuperação em PASSWORD_RECOVERY e ignora resposta tardia após unmount', async () => {
  const harness = await mountTestElement();
  const mock = createMockSupabaseAuthClient({ deferGetSession: true });
  const authRef: { current: AuthContextValue | null } = { current: null };

  const Probe: React.FC = () => {
    const ctx = useAuth();
    authRef.current = ctx;
    return <div>{ctx.isRecoveryMode ? 'recovery' : 'normal'}</div>;
  };

  await act(async () => {
    harness.root.render(
      <AuthProvider clientOverride={mock.client} wireApiAuth={false}>
        <Probe />
      </AuthProvider>,
    );
  });

  await act(async () => {
    mock.emitAuthStateChange('PASSWORD_RECOVERY', makeSession({ email: 'rec@escapecad.test' }));
  });
  assert.equal(authRef.current?.isRecoveryMode, true);

  await act(async () => {
    const res = await authRef.current!.updatePassword('novaSenha123');
    assert.equal(res.ok, true);
  });
  assert.equal(authRef.current?.isRecoveryMode, false);

  await harness.cleanup();
  mock.resolvePendingGetSession?.(makeSession());
  await flushPromises();
  assert.equal(mock.getListenerCount(), 0);
});
