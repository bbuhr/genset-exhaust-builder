import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  mapSupabaseError,
  PersistenceError,
  sanitizeTechnicalMessage,
} from './errors.ts';
import {
  createSupabaseUserClient,
  getSupabaseConfigStatus,
  getSupabaseClient,
  getSupabasePublicConfigStatus,
  resetSupabaseClient,
} from './supabase.ts';
import { createSupabaseTokenVerifier, extractBearerToken } from '../middleware/auth.ts';

test('Database errors: mapeia erros de conexão, auth, JWT, RLS, tabela ausente, FK, unique e timeout sem expor segredos', () => {
  const timeoutErr = mapSupabaseError({ name: 'AbortError', message: 'Aborted timeout' });
  assert.equal(timeoutErr.code, 'TIMEOUT');
  assert.equal(timeoutErr.statusCode, 504);

  const authErr = mapSupabaseError({ status: 401, message: 'Invalid API key' });
  assert.equal(authErr.code, 'AUTH_INVALID');
  assert.equal(authErr.statusCode, 503);

  const jwtErr = mapSupabaseError({ code: 'PGRST301', status: 401, message: 'JWT expired' });
  assert.equal(jwtErr.code, 'UNAUTHORIZED');
  assert.equal(jwtErr.statusCode, 401);

  const rlsErr = mapSupabaseError({
    code: '42501',
    message: 'new row violates row-level security policy for table "projects"',
  });
  assert.equal(rlsErr.code, 'FORBIDDEN');
  assert.equal(rlsErr.statusCode, 403);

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

test('Supabase client: falha explicitamente com 503 CONFIG_MISSING quando credenciais estão ausentes e cria cliente por requisição isolado', async () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const prevAnon = process.env.SUPABASE_ANON_KEY;
  const prevPub = process.env.SUPABASE_PUBLISHABLE_KEY;
  try {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
    resetSupabaseClient();

    const status = getSupabaseConfigStatus();
    assert.equal(status.configured, false);
    assert.deepEqual(status.missingVars, ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);

    const publicStatus = getSupabasePublicConfigStatus();
    assert.equal(publicStatus.configured, false);
    assert.deepEqual(publicStatus.missingVars, ['SUPABASE_URL', 'SUPABASE_ANON_KEY']);

    assert.throws(
      () => getSupabaseClient(),
      (err: unknown) =>
        err instanceof PersistenceError &&
        err.code === 'CONFIG_MISSING' &&
        err.statusCode === 503,
    );

    assert.throws(
      () => createSupabaseUserClient('valid.jwt.token'),
      (err: unknown) =>
        err instanceof PersistenceError &&
        err.code === 'CONFIG_MISSING' &&
        err.statusCode === 503,
    );

    assert.throws(
      () => createSupabaseUserClient('   '),
      (err: unknown) =>
        err instanceof PersistenceError &&
        err.code === 'UNAUTHORIZED' &&
        err.statusCode === 401,
    );
  } finally {
    if (prevUrl !== undefined) process.env.SUPABASE_URL = prevUrl;
    if (prevKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
    if (prevAnon !== undefined) process.env.SUPABASE_ANON_KEY = prevAnon;
    if (prevPub !== undefined) process.env.SUPABASE_PUBLISHABLE_KEY = prevPub;
    resetSupabaseClient();
  }
});

test('Auth middleware helpers: extração Bearer e validação via supabaseAdmin.auth.getUser(token)', async () => {
  assert.equal(extractBearerToken(undefined), null);
  assert.equal(extractBearerToken(''), null);
  assert.equal(extractBearerToken('Basic abc'), null);
  assert.equal(extractBearerToken('Bearer '), null);
  assert.equal(extractBearerToken('Bearer tok extra'), null);
  assert.equal(extractBearerToken('Bearer jwt-123'), 'jwt-123');
  assert.equal(extractBearerToken('bearer jwt-456'), 'jwt-456');

  const verifier = createSupabaseTokenVerifier(
    () =>
      ({
        auth: {
          async getUser(token: string) {
            if (token === 'valid-tok') {
              return {
                data: { user: { id: 'uid-1', email: 'eng@escapecad.local', role: 'authenticated' } },
                error: null,
              };
            }
            if (token === 'expired-tok') {
              return { data: { user: null }, error: { message: 'JWT expired', status: 401 } };
            }
            if (token === 'net-err') {
              return {
                data: { user: null },
                error: { name: 'AuthRetryableFetchError', message: 'fetch failed', status: 0 },
              };
            }
            if (token === 'timeout-err') {
              return {
                data: { user: null },
                error: { name: 'AbortError', message: 'Supabase request timeout' },
              };
            }
            return { data: { user: null }, error: null };
          },
        },
      }) as unknown as SupabaseClient,
  );

  const valid = await verifier('valid-tok');
  assert.deepEqual(valid, {
    id: 'uid-1',
    email: 'eng@escapecad.local',
    role: 'authenticated',
  });

  await assert.rejects(
    () => verifier('expired-tok'),
    (err: unknown) => err instanceof PersistenceError && err.statusCode === 401 && err.code === 'UNAUTHORIZED',
  );

  await assert.rejects(
    () => verifier('unknown-tok'),
    (err: unknown) => err instanceof PersistenceError && err.statusCode === 401 && err.code === 'UNAUTHORIZED',
  );

  await assert.rejects(
    () => verifier('net-err'),
    (err: unknown) =>
      err instanceof PersistenceError && err.statusCode === 503 && err.code === 'CONNECTION_ERROR',
  );

  await assert.rejects(
    () => verifier('timeout-err'),
    (err: unknown) => err instanceof PersistenceError && err.statusCode === 504 && err.code === 'TIMEOUT',
  );
});
