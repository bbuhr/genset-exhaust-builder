import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { AuthChangeEvent, Session, SupabaseClient, User } from '@supabase/supabase-js';
import { configureApiAuth } from '../api/client.ts';
import {
  buildAuthRedirectUrl,
  clearSupabaseCallbackFromAddressBar,
  hasRecoveryCallbackParams,
  parseSupabaseCallbackError,
} from './navigation.ts';
import { getSupabaseClientState, mapAuthErrorMessage } from './supabaseClient.ts';

export interface AuthActionResult {
  ok: boolean;
  error?: string;
}

export interface SignUpResult extends AuthActionResult {
  needsEmailConfirmation: boolean;
}

export interface AuthContextValue {
  user: User | null;
  session: Session | null;
  loading: boolean;
  isAuthenticated: boolean;
  isRecoveryMode: boolean;
  configError: string | null;
  sessionExpired: boolean;
  authNotice: string | null;
  authError: string | null;
  signIn: (email: string, password: string) => Promise<AuthActionResult>;
  signUp: (email: string, password: string) => Promise<SignUpResult>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<AuthActionResult>;
  updatePassword: (newPassword: string) => Promise<AuthActionResult>;
  cancelRecoveryMode: () => Promise<void>;
  getAccessToken: () => Promise<string | null>;
  refreshAccessToken: () => Promise<string | null>;
  markSessionExpired: (message?: string) => Promise<void>;
  clearFeedback: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  children: React.ReactNode;
  clientOverride?: SupabaseClient | null;
  configErrorOverride?: string | null;
  originOverride?: string;
  basePathOverride?: string;
  wireApiAuth?: boolean;
}

function getBrowserEnvDefaults() {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';
  const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
  const basePath = metaEnv.BASE_URL ?? '/';
  const hash = typeof window !== 'undefined' ? window.location?.hash ?? '' : '';
  const search = typeof window !== 'undefined' ? window.location?.search ?? '' : '';
  return { origin, basePath, hash, search };
}

export const AuthProvider: React.FC<AuthProviderProps> = ({
  children,
  clientOverride,
  configErrorOverride,
  originOverride,
  basePathOverride,
  wireApiAuth = true,
}) => {
  const resolvedClientState = useMemo(() => {
    if (clientOverride !== undefined || configErrorOverride !== undefined) {
      return {
        client: clientOverride ?? null,
        configError: configErrorOverride ?? null,
      };
    }
    return getSupabaseClientState();
  }, [clientOverride, configErrorOverride]);

  const supabase = resolvedClientState.client;
  const configError = resolvedClientState.configError;

  const browserDefaults = getBrowserEnvDefaults();
  const origin = originOverride ?? browserDefaults.origin;
  const basePath = basePathOverride ?? browserDefaults.basePath;

  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(() => Boolean(supabase));
  const [isRecoveryMode, setIsRecoveryMode] = useState<boolean>(() =>
    hasRecoveryCallbackParams(browserDefaults.hash, browserDefaults.search),
  );
  const [sessionExpired, setSessionExpired] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(() =>
    parseSupabaseCallbackError(browserDefaults.hash, browserDefaults.search),
  );

  const sessionRef = useRef<Session | null>(null);
  const refreshInFlightRef = useRef<Promise<string | null> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      setSession(null);
      setUser(null);
      return;
    }

    let active = true;
    setLoading(true);

    const applySession = (nextSession: Session | null, event?: AuthChangeEvent) => {
      if (!active || !mountedRef.current) return;

      sessionRef.current = nextSession;
      setSession(nextSession);
      setUser(nextSession?.user ?? null);

      if (event === 'PASSWORD_RECOVERY') {
        setIsRecoveryMode(true);
        setSessionExpired(false);
        setAuthError(null);
        clearSupabaseCallbackFromAddressBar();
      } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        setSessionExpired(false);
        if (event === 'SIGNED_IN') {
          clearSupabaseCallbackFromAddressBar();
        }
      } else if (event === 'SIGNED_OUT') {
        setIsRecoveryMode(false);
      }
    };

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      applySession(nextSession, event);
      if (active && mountedRef.current) {
        setLoading(false);
      }
    });

    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active || !mountedRef.current) return;
        if (error) {
          setAuthError(mapAuthErrorMessage(error));
          applySession(null);
        } else {
          applySession(data.session ?? null);
        }
      })
      .catch(() => {
        if (!active || !mountedRef.current) return;
        applySession(null);
      })
      .finally(() => {
        if (active && mountedRef.current) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [supabase]);

  const clearFeedback = useCallback(() => {
    setAuthError(null);
    setAuthNotice(null);
    setSessionExpired(false);
  }, []);

  const signIn = useCallback(
    async (email: string, password: string): Promise<AuthActionResult> => {
      if (!supabase) {
        return { ok: false, error: configError ?? 'Serviço de autenticação não configurado.' };
      }
      setAuthError(null);
      setAuthNotice(null);
      setSessionExpired(false);

      try {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) {
          const message = mapAuthErrorMessage(error);
          if (mountedRef.current) setAuthError(message);
          return { ok: false, error: message };
        }

        if (mountedRef.current) {
          sessionRef.current = data.session ?? null;
          setSession(data.session ?? null);
          setUser(data.user ?? data.session?.user ?? null);
          setIsRecoveryMode(false);
        }
        return { ok: true };
      } catch (err) {
        const message = mapAuthErrorMessage(err);
        if (mountedRef.current) setAuthError(message);
        return { ok: false, error: message };
      }
    },
    [supabase, configError],
  );

  const signUp = useCallback(
    async (email: string, password: string): Promise<SignUpResult> => {
      if (!supabase) {
        return {
          ok: false,
          needsEmailConfirmation: false,
          error: configError ?? 'Serviço de autenticação não configurado.',
        };
      }
      setAuthError(null);
      setAuthNotice(null);
      setSessionExpired(false);

      try {
        const emailRedirectTo = buildAuthRedirectUrl(origin, basePath);
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo },
        });
        if (error) {
          const message = mapAuthErrorMessage(error);
          if (mountedRef.current) setAuthError(message);
          return { ok: false, needsEmailConfirmation: false, error: message };
        }

        if (data.session) {
          if (mountedRef.current) {
            sessionRef.current = data.session;
            setSession(data.session);
            setUser(data.user ?? data.session.user);
            setIsRecoveryMode(false);
          }
          return { ok: true, needsEmailConfirmation: false };
        }

        const confirmMsg =
          'Cadastro realizado. Enviamos um link de confirmação para o seu e-mail antes do primeiro acesso.';
        if (mountedRef.current) {
          setAuthNotice(confirmMsg);
        }
        return { ok: true, needsEmailConfirmation: true };
      } catch (err) {
        const message = mapAuthErrorMessage(err);
        if (mountedRef.current) setAuthError(message);
        return { ok: false, needsEmailConfirmation: false, error: message };
      }
    },
    [supabase, configError, origin, basePath],
  );

  const signOut = useCallback(async (): Promise<void> => {
    refreshInFlightRef.current = null;
    if (mountedRef.current) {
      sessionRef.current = null;
      setSession(null);
      setUser(null);
      setIsRecoveryMode(false);
      setSessionExpired(false);
      setAuthError(null);
      setAuthNotice(null);
    }
    if (!supabase) return;
    try {
      await supabase.auth.signOut();
    } catch {
      // Estado local já foi limpo com segurança
    }
  }, [supabase]);

  const resetPassword = useCallback(
    async (email: string): Promise<AuthActionResult> => {
      if (!supabase) {
        return { ok: false, error: configError ?? 'Serviço de autenticação não configurado.' };
      }
      setAuthError(null);
      setAuthNotice(null);

      try {
        const redirectTo = buildAuthRedirectUrl(origin, basePath);
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo,
        });
        if (error) {
          const message = mapAuthErrorMessage(error);
          if (mountedRef.current) setAuthError(message);
          return { ok: false, error: message };
        }
        if (mountedRef.current) {
          setAuthNotice(
            'Se o e-mail estiver cadastrado, enviaremos instruções para redefinição de senha.',
          );
        }
        return { ok: true };
      } catch (err) {
        const message = mapAuthErrorMessage(err);
        if (mountedRef.current) setAuthError(message);
        return { ok: false, error: message };
      }
    },
    [supabase, configError, origin, basePath],
  );

  const updatePassword = useCallback(
    async (newPassword: string): Promise<AuthActionResult> => {
      if (!supabase) {
        return { ok: false, error: configError ?? 'Serviço de autenticação não configurado.' };
      }
      setAuthError(null);
      setAuthNotice(null);

      try {
        const { data, error } = await supabase.auth.updateUser({ password: newPassword });
        if (error) {
          const message = mapAuthErrorMessage(error);
          if (mountedRef.current) setAuthError(message);
          return { ok: false, error: message };
        }
        if (mountedRef.current) {
          if (data.user) {
            setUser(data.user);
          }
          setIsRecoveryMode(false);
          setAuthNotice('Senha atualizada com sucesso.');
        }
        return { ok: true };
      } catch (err) {
        const message = mapAuthErrorMessage(err);
        if (mountedRef.current) setAuthError(message);
        return { ok: false, error: message };
      }
    },
    [supabase, configError],
  );

  const cancelRecoveryMode = useCallback(async (): Promise<void> => {
    await signOut();
  }, [signOut]);

  const getAccessToken = useCallback(async (): Promise<string | null> => {
    if (sessionRef.current?.access_token) {
      return sessionRef.current.access_token;
    }
    if (!supabase) {
      return null;
    }
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token ?? null;
      if (data.session && mountedRef.current) {
        sessionRef.current = data.session;
        setSession(data.session);
        setUser(data.session.user);
      }
      return token;
    } catch {
      return null;
    }
  }, [supabase]);

  const refreshAccessToken = useCallback(async (): Promise<string | null> => {
    if (!supabase) {
      return null;
    }
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }

    const promise = (async () => {
      try {
        const { data, error } = await supabase.auth.refreshSession();
        if (error || !data.session?.access_token) {
          return null;
        }
        if (mountedRef.current) {
          sessionRef.current = data.session;
          setSession(data.session);
          setUser(data.session.user);
          setSessionExpired(false);
        }
        return data.session.access_token;
      } catch {
        return null;
      } finally {
        refreshInFlightRef.current = null;
      }
    })();

    refreshInFlightRef.current = promise;
    return promise;
  }, [supabase]);

  const markSessionExpired = useCallback(
    async (message = 'Sua sessão expirou. Faça login novamente para continuar.'): Promise<void> => {
      refreshInFlightRef.current = null;
      if (mountedRef.current) {
        sessionRef.current = null;
        setSession(null);
        setUser(null);
        setIsRecoveryMode(false);
        setSessionExpired(true);
        setAuthNotice(null);
        setAuthError(message);
      }
      if (!supabase) return;
      try {
        await supabase.auth.signOut({ scope: 'local' });
      } catch {
        // ignore local cleanup failure
      }
    },
    [supabase],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      session,
      loading,
      isAuthenticated: Boolean(session?.access_token && user),
      isRecoveryMode,
      configError,
      sessionExpired,
      authNotice,
      authError,
      signIn,
      signUp,
      signOut,
      resetPassword,
      updatePassword,
      cancelRecoveryMode,
      getAccessToken,
      refreshAccessToken,
      markSessionExpired,
      clearFeedback,
    }),
    [
      user,
      session,
      loading,
      isRecoveryMode,
      configError,
      sessionExpired,
      authNotice,
      authError,
      signIn,
      signUp,
      signOut,
      resetPassword,
      updatePassword,
      cancelRecoveryMode,
      getAccessToken,
      refreshAccessToken,
      markSessionExpired,
      clearFeedback,
    ],
  );

  const apiAuthBridgeRef = useRef({
    getAccessToken,
    refreshAccessToken,
    markSessionExpired,
  });
  apiAuthBridgeRef.current = {
    getAccessToken,
    refreshAccessToken,
    markSessionExpired,
  };

  if (wireApiAuth) {
    configureApiAuth({
      getAccessToken: () => apiAuthBridgeRef.current.getAccessToken(),
      refreshAccessToken: () => apiAuthBridgeRef.current.refreshAccessToken(),
      onSessionExpired: (msg) => apiAuthBridgeRef.current.markSessionExpired(msg),
    });
  }

  useEffect(() => {
    if (!wireApiAuth) return;
    configureApiAuth({
      getAccessToken: () => apiAuthBridgeRef.current.getAccessToken(),
      refreshAccessToken: () => apiAuthBridgeRef.current.refreshAccessToken(),
      onSessionExpired: (msg) => apiAuthBridgeRef.current.markSessionExpired(msg),
    });
    return () => {
      configureApiAuth(null);
    };
  }, [wireApiAuth]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth deve ser utilizado dentro de um AuthProvider.');
  }
  return ctx;
}
