import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSupabaseClientState,
  mapAuthErrorMessage,
  resetSupabaseClientForTests,
  validateSupabasePublicConfig,
} from './supabaseClient.ts';

test('validateSupabasePublicConfig rejeita ausência ou URL inválida sem lançar exceção', () => {
  const missing = validateSupabasePublicConfig({ url: '', anonKey: '' });
  assert.equal(missing.url, null);
  assert.equal(missing.anonKey, null);
  assert.match(missing.error ?? '', /VITE_SUPABASE_URL/i);

  const badUrl = validateSupabasePublicConfig({
    url: 'nao-e-uma-url',
    anonKey: 'anon-key-publica',
  });
  assert.match(badUrl.error ?? '', /URL válida/i);

  const valid = validateSupabasePublicConfig({
    url: 'https://exemplo.supabase.co',
    anonKey: 'sb_publishable_teste_123',
  });
  assert.equal(valid.error, null);
  assert.equal(valid.url, 'https://exemplo.supabase.co');
});

test('getSupabaseClientState retorna singleton configurado quando variáveis públicas são válidas', () => {
  resetSupabaseClientForTests();

  const first = getSupabaseClientState({
    url: 'https://exemplo.supabase.co',
    anonKey: 'anon_key_1',
  });
  const second = getSupabaseClientState({
    url: 'https://exemplo.supabase.co',
    anonKey: 'anon_key_1',
  });

  assert.equal(first.configError, null);
  assert.ok(first.client);
  assert.equal(first.client, second.client);

  resetSupabaseClientForTests();
});

test('mapAuthErrorMessage traduz erros comuns de autenticação para português', () => {
  assert.equal(
    mapAuthErrorMessage({ message: 'Invalid login credentials' }),
    'E-mail ou senha inválidos.',
  );
  assert.equal(
    mapAuthErrorMessage({ message: 'Email not confirmed' }),
    'Confirme seu e-mail antes de acessar o sistema.',
  );
  assert.match(mapAuthErrorMessage({ message: 'User already registered' }), /já está cadastrado/i);
  assert.match(mapAuthErrorMessage({ message: 'Auth session missing!' }), /sessão expirou/i);
  assert.match(mapAuthErrorMessage({ status: 429, message: 'Rate limit' }), /Muitas solicitações/i);
  assert.match(mapAuthErrorMessage({ message: 'Failed to fetch' }), /comunicar/i);
});
