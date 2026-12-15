import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAuthRedirectUrl,
  buildHashRouteUrl,
  formatHashForRoute,
  hasRecoveryCallbackParams,
  isSupabaseAuthCallbackHash,
  normalizeBasePath,
  parseHashRoute,
  parseSupabaseCallbackError,
} from './navigation.ts';

test('normalizeBasePath normaliza raiz e subcaminho de GitHub Pages', () => {
  assert.equal(normalizeBasePath(undefined), '/');
  assert.equal(normalizeBasePath(''), '/');
  assert.equal(normalizeBasePath('/'), '/');
  assert.equal(normalizeBasePath('genset-exhaust-builder'), '/genset-exhaust-builder/');
  assert.equal(normalizeBasePath('/genset-exhaust-builder'), '/genset-exhaust-builder/');
  assert.equal(normalizeBasePath('/genset-exhaust-builder/'), '/genset-exhaust-builder/');
});

test('buildAuthRedirectUrl e buildHashRouteUrl preservam subcaminho do GitHub Pages', () => {
  assert.equal(
    buildAuthRedirectUrl('https://bbuhr.github.io', '/genset-exhaust-builder/'),
    'https://bbuhr.github.io/genset-exhaust-builder/',
  );
  assert.equal(
    buildAuthRedirectUrl('https://bbuhr.github.io/', 'genset-exhaust-builder'),
    'https://bbuhr.github.io/genset-exhaust-builder/',
  );
  assert.equal(
    buildHashRouteUrl('https://bbuhr.github.io', '/genset-exhaust-builder/', 'reset-password'),
    'https://bbuhr.github.io/genset-exhaust-builder/#/reset-password',
  );
  assert.equal(
    buildHashRouteUrl('http://localhost:3000', '/', 'sheets'),
    'http://localhost:3000/#/sheets',
  );
});

test('parseHashRoute reconhece rotas privadas e de autenticação e preserva callbacks do Supabase', () => {
  assert.equal(parseHashRoute('#/login'), 'login');
  assert.equal(parseHashRoute('#/signup'), 'signup');
  assert.equal(parseHashRoute('#/forgot-password'), 'forgot-password');
  assert.equal(parseHashRoute('#/reset-password'), 'reset-password');
  assert.equal(parseHashRoute('#/projects'), 'projects');
  assert.equal(parseHashRoute('#/sheets'), 'sheets');
  assert.equal(parseHashRoute('#/desconhecida'), null);
  assert.equal(parseHashRoute(''), null);
  assert.equal(formatHashForRoute('dashboard'), '#/dashboard');

  const recoveryHash = '#access_token=jwt_abc&refresh_token=ref_123&type=recovery';
  assert.equal(isSupabaseAuthCallbackHash(recoveryHash), true);
  assert.equal(parseHashRoute(recoveryHash), null);
  assert.equal(hasRecoveryCallbackParams(recoveryHash, ''), true);
  assert.equal(hasRecoveryCallbackParams('', '?type=recovery&code=pkce_123'), true);
});

test('parseSupabaseCallbackError traduz erros de link expirado ou inválido', () => {
  assert.equal(parseSupabaseCallbackError('#/login', ''), null);
  assert.match(
    parseSupabaseCallbackError('#error=access_denied&error_code=otp_expired', '') ?? '',
    /expirou/i,
  );
  assert.match(
    parseSupabaseCallbackError('', '?error=access_denied&error_description=Invalid+link') ?? '',
    /inválido/i,
  );
});
