import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mapSupabaseError,
  PersistenceError,
  sanitizeTechnicalMessage,
} from './errors.ts';
import { getSupabaseConfigStatus, getSupabaseClient, resetSupabaseClient } from './supabase.ts';

test('Database errors: mapeia erros de conexão, auth, tabela ausente, FK, unique e timeout sem expor segredos', () => {
  const timeoutErr = mapSupabaseError({ name: 'AbortError', message: 'Aborted timeout' });
  assert.equal(timeoutErr.code, 'TIMEOUT');
  assert.equal(timeoutErr.statusCode, 504);

  const authErr = mapSupabaseError({ status: 401, message: 'Invalid API key' });
  assert.equal(authErr.code, 'AUTH_INVALID');
  assert.equal(authErr.statusCode, 503);

  const missingTableErr = mapSupabaseError({ code: 'PGRST205', message: 'Could not find the table' });
  assert.equal(missingTableErr.code, 'TABLE_MISSING');
  assert.equal(missingTableErr.statusCode, 503);

  const uniqueErr = mapSupabaseError({ code: '23505', message: 'duplicate key' }, { uniqueMessage: 'Duplicado' });
  assert.equal(uniqueErr.code, 'UNIQUE_VIOLATION');
  assert.equal(uniqueErr.statusCode, 400);
  assert.equal(uniqueErr.message, 'Duplicado');

  const fkErr = mapSupabaseError({ code: '23503', message: 'fk violation' }, { foreignKeyMessage: 'Pai ausente' });
  assert.equal(fkErr.code, 'FOREIGN_KEY_VIOLATION');
  assert.equal(fkErr.statusCode, 404);
  assert.equal(fkErr.message, 'Pai ausente');

  const connErr = mapSupabaseError({ code: 'ECONNREFUSED', message: 'fetch failed' });
  assert.equal(connErr.code, 'CONNECTION_ERROR');
  assert.equal(connErr.statusCode, 503);

  const sanitized = sanitizeTechnicalMessage(
    'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig sb_secret_abc123456',
  );
  assert.ok(!sanitized.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.ok(!sanitized.includes('sb_secret_abc123456'));
});

test('Supabase client: falha explicitamente com 503 CONFIG_MISSING quando credenciais estão ausentes (sem fallback SQLite)', () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    resetSupabaseClient();

    const status = getSupabaseConfigStatus();
    assert.equal(status.configured, false);
    assert.deepEqual(status.missingVars, ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);

    assert.throws(
      () => getSupabaseClient(),
      (err: unknown) =>
        err instanceof PersistenceError &&
        err.code === 'CONFIG_MISSING' &&
        err.statusCode === 503,
    );
  } finally {
    if (prevUrl !== undefined) process.env.SUPABASE_URL = prevUrl;
    if (prevKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    resetSupabaseClient();
  }
});
