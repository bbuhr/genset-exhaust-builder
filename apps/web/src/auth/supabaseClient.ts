import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseEnvConfig {
  url?: string;
  anonKey?: string;
}

export interface SupabaseClientState {
  client: SupabaseClient | null;
  configError: string | null;
}

let cachedClient: SupabaseClient | null = null;
let cachedConfigKey: string | null = null;

function readViteSupabaseEnv(): SupabaseEnvConfig {
  const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
  return {
    url: metaEnv.VITE_SUPABASE_URL,
    anonKey: metaEnv.VITE_SUPABASE_ANON_KEY,
  };
}

export function validateSupabasePublicConfig(env: SupabaseEnvConfig): {
  url: string | null;
  anonKey: string | null;
  error: string | null;
} {
  const url = (env.url ?? '').trim();
  const anonKey = (env.anonKey ?? '').trim();

  if (!url || !anonKey) {
    return {
      url: null,
      anonKey: null,
      error:
        'Autenticação indisponível: configure VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no ambiente do frontend.',
    };
  }

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return {
        url: null,
        anonKey: null,
        error: 'Configuração inválida: VITE_SUPABASE_URL deve utilizar protocolo HTTP ou HTTPS.',
      };
    }
  } catch {
    return {
      url: null,
      anonKey: null,
      error: 'Configuração inválida: VITE_SUPABASE_URL não é uma URL válida.',
    };
  }

  return { url, anonKey, error: null };
}

export function getSupabaseClientState(
  envOverride?: SupabaseEnvConfig,
): SupabaseClientState {
  const validation = validateSupabasePublicConfig(envOverride ?? readViteSupabaseEnv());
  if (validation.error || !validation.url || !validation.anonKey) {
    return {
      client: null,
      configError: validation.error ?? 'Configuração do Supabase ausente.',
    };
  }

  const nextKey = `${validation.url}::${validation.anonKey}`;
  if (!cachedClient || cachedConfigKey !== nextKey) {
    cachedClient = createClient(validation.url, validation.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
      },
    });
    cachedConfigKey = nextKey;
  }

  return {
    client: cachedClient,
    configError: null,
  };
}

export function resetSupabaseClientForTests(): void {
  cachedClient = null;
  cachedConfigKey = null;
}

export function mapAuthErrorMessage(err: unknown): string {
  const raw =
    typeof err === 'string'
      ? err
      : err && typeof err === 'object' && 'message' in err
        ? String((err as { message?: unknown }).message ?? '')
        : '';
  const status =
    err && typeof err === 'object' && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : undefined;

  const lower = raw.toLowerCase();

  if (lower.includes('invalid login credentials') || lower.includes('invalid_credentials')) {
    return 'E-mail ou senha inválidos.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Confirme seu e-mail antes de acessar o sistema.';
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return 'Este e-mail já está cadastrado. Tente entrar ou recuperar sua senha.';
  }
  if (
    lower.includes('password should be at least') ||
    lower.includes('weak password') ||
    lower.includes('password is too short')
  ) {
    return 'A senha não atende aos requisitos mínimos de segurança (mínimo de 6 caracteres).';
  }
  if (lower.includes('same password') || lower.includes('different from the old password')) {
    return 'A nova senha deve ser diferente da senha atual.';
  }
  if (
    lower.includes('auth session missing') ||
    lower.includes('session_not_found') ||
    lower.includes('refresh_token') ||
    lower.includes('jwt expired')
  ) {
    return 'Sua sessão expirou ou não foi encontrada. Faça login novamente.';
  }
  if (status === 429 || lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Muitas solicitações em sequência. Aguarde alguns instantes antes de tentar novamente.';
  }
  if (lower.includes('signup is disabled') || lower.includes('signups not allowed')) {
    return 'O cadastro de novas contas está temporariamente desabilitado neste ambiente.';
  }
  if (
    lower.includes('failed to fetch') ||
    lower.includes('network') ||
    lower.includes('fetch failed') ||
    lower.includes('timeout')
  ) {
    return 'Não foi possível comunicar com o serviço de autenticação. Verifique sua conexão e tente novamente.';
  }

  return 'Não foi possível concluir a operação de autenticação. Verifique os dados e tente novamente.';
}
