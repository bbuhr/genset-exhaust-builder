import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { AuthScreens } from './AuthScreens.tsx';
import type { AuthRouteId } from '../auth/navigation.ts';
import { flushPromises, mountTestElement, setInputValue } from '../test-helpers/dom.ts';

test('AuthScreens valida login inválido, alterna visibilidade de senha e envia login válido', async () => {
  const harness = await mountTestElement();
  const loginCalls: Array<{ email: string; password: string }> = [];
  let currentMode: AuthRouteId = 'login';

  const renderScreen = async (mode: AuthRouteId = currentMode) => {
    currentMode = mode;
    await act(async () => {
      harness.root.render(
        React.createElement(AuthScreens, {
          mode: currentMode,
          onChangeMode: (next) => {
            currentMode = next;
          },
          hasRecoverySession: false,
          sessionExpired: false,
          authError: null,
          authNotice: null,
          onClearFeedback: () => {},
          onSignIn: async (email, password) => {
            loginCalls.push({ email, password });
            return { ok: true };
          },
          onSignUp: async () => ({ ok: true, needsEmailConfirmation: true }),
          onResetPassword: async () => ({ ok: true }),
          onUpdatePassword: async () => ({ ok: true }),
          onCancelRecovery: async () => {},
        }),
      );
    });
  };

  try {
    await renderScreen('login');
    const form = harness.container.querySelector('form')!;
    const emailInput = harness.container.querySelector('#auth-login-email') as HTMLInputElement;
    const pwdInput = harness.container.querySelector('#auth-login-password') as HTMLInputElement;

    await setInputValue(emailInput, 'invalido');
    await act(async () => {
      form.dispatchEvent(new harness.dom.window.Event('submit', { bubbles: true, cancelable: true }));
    });
    assert.match(harness.container.textContent ?? '', /e-mail válido/i);
    assert.equal(loginCalls.length, 0);

    const toggleBtn = harness.container.querySelector(
      'button[aria-label="Mostrar senha"]',
    ) as HTMLButtonElement;
    assert.equal(pwdInput.type, 'password');
    await act(async () => {
      toggleBtn.click();
    });
    assert.equal(pwdInput.type, 'text');

    await setInputValue(emailInput, 'eng@escapecad.test');
    await setInputValue(pwdInput, 'senha123');
    await act(async () => {
      form.dispatchEvent(new harness.dom.window.Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushPromises();

    assert.deepEqual(loginCalls, [{ email: 'eng@escapecad.test', password: 'senha123' }]);
  } finally {
    await harness.cleanup();
  }
});

test('AuthScreens valida cadastro, exibe aviso de confirmação de e-mail, recuperação e redefinição de senha', async () => {
  const harness = await mountTestElement();
  const signUpCalls: Array<{ email: string; password: string }> = [];
  const resetCalls: string[] = [];
  const updateCalls: string[] = [];

  const renderMode = async (mode: AuthRouteId, hasRecoverySession = false, authNotice: string | null = null) => {
    await act(async () => {
      harness.root.render(
        React.createElement(AuthScreens, {
          mode,
          onChangeMode: () => {},
          hasRecoverySession,
          sessionExpired: false,
          authError: null,
          authNotice,
          onClearFeedback: () => {},
          onSignIn: async () => ({ ok: true }),
          onSignUp: async (email, password) => {
            signUpCalls.push({ email, password });
            return { ok: true, needsEmailConfirmation: true };
          },
          onResetPassword: async (email) => {
            resetCalls.push(email);
            return { ok: true };
          },
          onUpdatePassword: async (password) => {
            updateCalls.push(password);
            return { ok: true };
          },
          onCancelRecovery: async () => {},
        }),
      );
    });
  };

  try {
    await renderMode('signup');
    const signupForm = harness.container.querySelector('form')!;
    const signupEmail = harness.container.querySelector('#auth-signup-email') as HTMLInputElement;
    const signupPwd = harness.container.querySelector('#auth-signup-password') as HTMLInputElement;
    const signupConfirm = harness.container.querySelector('#auth-signup-confirm') as HTMLInputElement;

    await setInputValue(signupEmail, 'novo@escapecad.test');
    await setInputValue(signupPwd, '123456');
    await setInputValue(signupConfirm, 'diferente');
    await act(async () => {
      signupForm.dispatchEvent(
        new harness.dom.window.Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    assert.match(harness.container.textContent ?? '', /confirmação de senha não confere/i);
    assert.equal(signUpCalls.length, 0);

    await setInputValue(signupConfirm, '123456');
    await act(async () => {
      signupForm.dispatchEvent(
        new harness.dom.window.Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    await flushPromises();
    assert.deepEqual(signUpCalls, [{ email: 'novo@escapecad.test', password: '123456' }]);

    await renderMode(
      'forgot-password',
      false,
      'Se o e-mail estiver cadastrado, enviaremos instruções para redefinição de senha.',
    );
    const forgotForm = harness.container.querySelector('form')!;
    const forgotEmail = harness.container.querySelector('#auth-forgot-email') as HTMLInputElement;
    await setInputValue(forgotEmail, 'rec@escapecad.test');
    await act(async () => {
      forgotForm.dispatchEvent(
        new harness.dom.window.Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    await flushPromises();
    assert.deepEqual(resetCalls, ['rec@escapecad.test']);
    assert.match(harness.container.textContent ?? '', /enviaremos instruções/i);

    await renderMode('reset-password', false);
    assert.match(harness.container.textContent ?? '', /link de recuperação enviado/i);

    await renderMode('reset-password', true);
    const resetForm = harness.container.querySelector('form')!;
    const resetPwd = harness.container.querySelector('#auth-reset-password') as HTMLInputElement;
    const resetConfirm = harness.container.querySelector('#auth-reset-confirm') as HTMLInputElement;
    await setInputValue(resetPwd, 'novaSenha99');
    await setInputValue(resetConfirm, 'novaSenha99');
    await act(async () => {
      resetForm.dispatchEvent(
        new harness.dom.window.Event('submit', { bubbles: true, cancelable: true }),
      );
    });
    await flushPromises();
    assert.deepEqual(updateCalls, ['novaSenha99']);
  } finally {
    await harness.cleanup();
  }
});
