import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { mapSupabaseError, PersistenceError } from './errors.ts';

const DEFAULT_TIMEOUT_MS = 15_000;

export interface SupabaseConfigStatus {
  configured: boolean;
  missingVars: string[];
}

let cachedAdminClient: SupabaseClient | null = null;
let cachedAdminConfigKey = '';

export function getSupabaseAnonKey(env: NodeJS.ProcessEnv = process.env): string {
  return (env.SUPABASE_ANON_KEY ?? env.SUPABASE_PUBLISHABLE_KEY ?? '').trim();
}

export function getSupabaseConfigStatus(env: NodeJS.ProcessEnv = process.env): SupabaseConfigStatus {
  const missingVars: string[] = [];
  const url = (env.SUPABASE_URL ?? '').trim();
  const key = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();

  if (!url) missingVars.push('SUPABASE_URL');
  if (!key) missingVars.push('SUPABASE_SERVICE_ROLE_KEY');

  return {
    configured: missingVars.length === 0,
    missingVars,
  };
}

export function getSupabasePublicConfigStatus(
  env: NodeJS.ProcessEnv = process.env,
): SupabaseConfigStatus {
  const missingVars: string[] = [];
  const url = (env.SUPABASE_URL ?? '').trim();
  const anonKey = getSupabaseAnonKey(env);

  if (!url) missingVars.push('SUPABASE_URL');
  if (!anonKey) missingVars.push('SUPABASE_ANON_KEY');

  return {
    configured: missingVars.length === 0,
    missingVars,
  };
}

export function getSupabaseAuthRuntimeStatus(
  env: NodeJS.ProcessEnv = process.env,
): SupabaseConfigStatus {
  const missingVars: string[] = [];
  const url = (env.SUPABASE_URL ?? '').trim();
  const anonKey = getSupabaseAnonKey(env);
  const serviceKey = (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();

  if (!url) missingVars.push('SUPABASE_URL');
  if (!anonKey) missingVars.push('SUPABASE_ANON_KEY');
  if (!serviceKey) missingVars.push('SUPABASE_SERVICE_ROLE_KEY');

  return {
    configured: missingVars.length === 0,
    missingVars,
  };
}

function validateSupabaseUrl(url: string): string {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new PersistenceError(
      'CONFIG_MISSING',
      503,
      'Configuração de URL do Supabase inválida no servidor.',
      'INVALID_SUPABASE_URL',
    );
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    throw new PersistenceError(
      'CONFIG_MISSING',
      503,
      'Protocolo da URL do Supabase inválido no servidor.',
      'INVALID_SUPABASE_PROTOCOL',
    );
  }

  return parsedUrl.toString().replace(/\/+$/, '');
}

function createFetchWithTimeout(timeoutMs: number): typeof fetch {
  return async (input, init) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Supabase request timeout')), timeoutMs);

    const upstreamSignal = init?.signal;
    if (upstreamSignal) {
      if (upstreamSignal.aborted) {
        controller.abort(upstreamSignal.reason);
      } else {
        upstreamSignal.addEventListener('abort', () => controller.abort(upstreamSignal.reason), {
          once: true,
        });
      }
    }

    try {
      return await fetch(input, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };
}

export function createSupabaseAdminClient(
  url: string,
  serviceRoleKey: string,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): SupabaseClient {
  const normalizedUrl = validateSupabaseUrl(url);

  return createClient(normalizedUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: createFetchWithTimeout(timeoutMs),
    },
  });
}

/**
 * Cria um cliente Supabase isolado por requisição usando a chave pública (`anon`/`publishable`)
 * e o token JWT do usuário autenticado, respeitando integralmente as políticas RLS.
 */
export function createSupabaseUserClient(
  accessToken: string,
  options: { url?: string; anonKey?: string; timeoutMs?: number } = {},
): SupabaseClient {
  const token = accessToken.trim();
  if (!token) {
    throw new PersistenceError(
      'UNAUTHORIZED',
      401,
      'Token de autenticação ausente ou inválido.',
      'UNAUTHORIZED',
    );
  }

  const url = (options.url ?? process.env.SUPABASE_URL ?? '').trim();
  const anonKey = (options.anonKey ?? getSupabaseAnonKey()).trim();
  if (!url || !anonKey) {
    throw new PersistenceError(
      'CONFIG_MISSING',
      503,
      'Persistência Supabase não configurada no servidor.',
      'CONFIG_MISSING',
    );
  }

  const normalizedUrl = validateSupabaseUrl(url);
  return createClient(normalizedUrl, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      fetch: createFetchWithTimeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    },
  });
}

/**
 * Retorna o cliente administrativo (`service_role`), de uso estrito para validação JWT
 * (`auth.getUser`) e rotinas administrativas internas. Nunca deve ser usado em rotas de usuário.
 */
export function getSupabaseAdminClient(): SupabaseClient {
  const status = getSupabaseConfigStatus();
  if (!status.configured) {
    throw new PersistenceError(
      'CONFIG_MISSING',
      503,
      'Persistência Supabase não configurada no servidor.',
      'CONFIG_MISSING',
    );
  }

  const url = process.env.SUPABASE_URL!.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
  const keyFingerprint = `${url}::${key.length}:${key.slice(0, 4)}`;

  if (!cachedAdminClient || cachedAdminConfigKey !== keyFingerprint) {
    cachedAdminClient = createSupabaseAdminClient(url, key);
    cachedAdminConfigKey = keyFingerprint;
  }

  return cachedAdminClient;
}

export function getSupabaseClient(): SupabaseClient {
  return getSupabaseAdminClient();
}

export function resetSupabaseClient(): void {
  cachedAdminClient = null;
  cachedAdminConfigKey = '';
}

export type HealthCheckStage = 'public_key' | 'admin_key';

export interface SupabaseHealthStatus {
  configured: boolean;
  connected: boolean;
  errorCode?: string;
  failedCheck?: HealthCheckStage;
}

export async function checkSupabaseHealth(
  options: { timeoutMs?: number } = {},
): Promise<SupabaseHealthStatus> {
  const status = getSupabaseAuthRuntimeStatus();
  if (!status.configured) {
    return { configured: false, connected: false, errorCode: 'CONFIG_MISSING' };
  }

  const url = process.env.SUPABASE_URL!.trim().replace(/\/+$/, '');
  const anonKey = getSupabaseAnonKey();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  try {
    validateSupabaseUrl(url);
  } catch {
    return {
      configured: true,
      connected: false,
      errorCode: 'CONFIG_MISSING',
    };
  }

  let publicRes: Response;
  try {
    publicRes = await fetch(`${url}/auth/v1/health`, {
      method: 'GET',
      headers: {
        apikey: anonKey,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const mapped = mapSupabaseError(err);
    return {
      configured: true,
      connected: false,
      errorCode: mapped.code,
      failedCheck: 'public_key',
    };
  }

  const publicContentType = publicRes.headers.get('content-type') ?? undefined;
  await publicRes.body?.cancel().catch(() => undefined);

  if (publicRes.status === 401 || publicRes.status === 403) {
    return {
      configured: true,
      connected: false,
      errorCode: 'AUTH_INVALID',
      failedCheck: 'public_key',
    };
  }

  if (!publicRes.ok) {
    const mapped = mapSupabaseError({
      status: publicRes.status,
      message: `Supabase Auth health HTTP ${publicRes.status}`,
    });
    return {
      configured: true,
      connected: false,
      errorCode: mapped.code,
      failedCheck: 'public_key',
    };
  }

  if (publicContentType && !publicContentType.toLowerCase().includes('json')) {
    return {
      configured: true,
      connected: false,
      errorCode: 'CONNECTION_ERROR',
      failedCheck: 'public_key',
    };
  }

  let adminRes: Response;
  try {
    adminRes = await fetch(`${url}/auth/v1/settings`, {
      method: 'GET',
      headers: {
        apikey: serviceRoleKey,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const mapped = mapSupabaseError(err);
    return {
      configured: true,
      connected: false,
      errorCode: mapped.code,
      failedCheck: 'admin_key',
    };
  }

  const adminContentType = adminRes.headers.get('content-type') ?? undefined;
  await adminRes.body?.cancel().catch(() => undefined);

  if (adminRes.status === 401 || adminRes.status === 403) {
    return {
      configured: true,
      connected: false,
      errorCode: 'AUTH_INVALID',
      failedCheck: 'admin_key',
    };
  }

  if (!adminRes.ok) {
    const mapped = mapSupabaseError({
      status: adminRes.status,
      message: `Supabase Auth settings HTTP ${adminRes.status}`,
    });
    return {
      configured: true,
      connected: false,
      errorCode: mapped.code,
      failedCheck: 'admin_key',
    };
  }

  if (adminContentType && !adminContentType.toLowerCase().includes('json')) {
    return {
      configured: true,
      connected: false,
      errorCode: 'CONNECTION_ERROR',
      failedCheck: 'admin_key',
    };
  }

  return {
    configured: true,
    connected: true,
  };
}
