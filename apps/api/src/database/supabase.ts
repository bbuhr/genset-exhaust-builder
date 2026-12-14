import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { mapSupabaseError, PersistenceError } from './errors.ts';

const DEFAULT_TIMEOUT_MS = 15_000;

export interface SupabaseConfigStatus {
  configured: boolean;
  missingVars: string[];
}

let cachedClient: SupabaseClient | null = null;
let cachedConfigKey = '';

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

  return createClient(parsedUrl.toString().replace(/\/+$/, ''), serviceRoleKey, {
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

export function getSupabaseClient(): SupabaseClient {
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

  if (!cachedClient || cachedConfigKey !== keyFingerprint) {
    cachedClient = createSupabaseAdminClient(url, key);
    cachedConfigKey = keyFingerprint;
  }

  return cachedClient;
}

export function resetSupabaseClient(): void {
  cachedClient = null;
  cachedConfigKey = '';
}

export type SupabaseKeyKind =
  | 'sb_secret'
  | 'sb_publishable'
  | 'jwt_service_role'
  | 'jwt_anon'
  | 'unknown';

function detectSupabaseKeyKind(key: string): SupabaseKeyKind {
  if (key.startsWith('sb_secret_')) return 'sb_secret';
  if (key.startsWith('sb_publishable_')) return 'sb_publishable';
  const parts = key.split('.');
  if (parts.length === 3 && parts[1]) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
        role?: unknown;
      };
      if (payload.role === 'service_role') return 'jwt_service_role';
      if (payload.role === 'anon') return 'jwt_anon';
    } catch {
      return 'unknown';
    }
  }
  return 'unknown';
}

export async function checkSupabaseHealth(): Promise<{
  configured: boolean;
  connected: boolean;
  restStatus?: number;
  restContentType?: string;
  keyKind?: SupabaseKeyKind;
  urlShape?: {
    isHttps: boolean;
    isSupabaseCoHost: boolean;
    hasRootPathOnly: boolean;
  };
  errorCode?: string;
  technicalCode?: string;
}> {
  const status = getSupabaseConfigStatus();
  if (!status.configured) {
    return { configured: false, connected: false, errorCode: 'CONFIG_MISSING' };
  }

  const url = process.env.SUPABASE_URL!.trim().replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
  const keyKind = detectSupabaseKeyKind(key);

  let urlShape:
    | { isHttps: boolean; isSupabaseCoHost: boolean; hasRootPathOnly: boolean }
    | undefined;
  try {
    const parsed = new URL(url);
    urlShape = {
      isHttps: parsed.protocol === 'https:',
      isSupabaseCoHost: parsed.hostname.endsWith('.supabase.co'),
      hasRootPathOnly: parsed.pathname === '' || parsed.pathname === '/',
    };
  } catch {
    return {
      configured: true,
      connected: false,
      keyKind,
      errorCode: 'CONFIG_MISSING',
      technicalCode: 'INVALID_SUPABASE_URL',
    };
  }

  try {
    const restRes = await fetch(`${url}/rest/v1/`, {
      method: 'GET',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
      },
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    const restContentType = restRes.headers.get('content-type') ?? undefined;

    if (restRes.status === 401 || restRes.status === 403) {
      return {
        configured: true,
        connected: false,
        restStatus: restRes.status,
        ...(restContentType ? { restContentType } : {}),
        keyKind,
        urlShape,
        errorCode: 'AUTH_INVALID',
        technicalCode: String(restRes.status),
      };
    }

    if (restContentType && !restContentType.toLowerCase().includes('json')) {
      return {
        configured: true,
        connected: false,
        restStatus: restRes.status,
        restContentType,
        keyKind,
        urlShape,
        errorCode: 'CONNECTION_ERROR',
        technicalCode: 'NON_JSON_REST_RESPONSE',
      };
    }

    const client = getSupabaseClient();
    const { error, status: queryStatus } = await client.from('app_settings').select('key').limit(1);
    if (error) {
      const mapped = mapSupabaseError({
        ...error,
        status: (error as { status?: number }).status ?? queryStatus,
      });
      return {
        configured: true,
        connected: false,
        restStatus: restRes.status,
        ...(restContentType ? { restContentType } : {}),
        keyKind,
        urlShape,
        errorCode: mapped.code,
        ...(mapped.technicalCode ? { technicalCode: mapped.technicalCode } : {}),
      };
    }
    return {
      configured: true,
      connected: true,
      restStatus: restRes.status,
      ...(restContentType ? { restContentType } : {}),
      keyKind,
      urlShape,
    };
  } catch (err) {
    const mapped = mapSupabaseError(err);
    return {
      configured: true,
      connected: false,
      keyKind,
      urlShape,
      errorCode: mapped.code,
      ...(mapped.technicalCode ? { technicalCode: mapped.technicalCode } : {}),
    };
  }
}
