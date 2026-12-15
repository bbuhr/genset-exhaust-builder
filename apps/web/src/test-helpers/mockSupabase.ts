import type { AuthChangeEvent, Session, SupabaseClient, User } from '@supabase/supabase-js';

export interface MockSupabaseAuthControls {
  client: SupabaseClient;
  emitAuthStateChange: (event: AuthChangeEvent, session: Session | null) => void;
  getListenerCount: () => number;
  getUnsubscribeCount: () => number;
  getRefreshCallCount: () => number;
  getSignOutCalls: () => Array<{ scope?: string }>;
  getSignUpRedirectUrls: () => Array<string | undefined>;
  getResetRedirectUrls: () => Array<string | undefined>;
  resolvePendingGetSession?: (session: Session | null) => void;
}

export function makeSession(overrides: {
  userId?: string;
  email?: string;
  accessToken?: string;
} = {}): Session {
  const userId = overrides.userId ?? 'user-uuid-1';
  const email = overrides.email ?? 'engenheiro@escapecad.test';
  const user: User = {
    id: userId,
    email,
    app_metadata: {},
    user_metadata: {},
    aud: 'authenticated',
    created_at: '2026-01-01T00:00:00.000Z',
  };
  return {
    access_token: overrides.accessToken ?? 'jwt-access-token-1',
    refresh_token: 'refresh-token-1',
    expires_in: 3600,
    token_type: 'bearer',
    user,
  };
}

export function createMockSupabaseAuthClient(options: {
  initialSession?: Session | null;
  deferGetSession?: boolean;
  signInResult?: { session: Session | null; error?: { message: string; status?: number } | null };
  signUpResult?: {
    session: Session | null;
    user?: User | null;
    error?: { message: string; status?: number } | null;
  };
  refreshResult?: { session: Session | null; error?: { message: string; status?: number } | null };
  resetPasswordError?: { message: string; status?: number } | null;
  updateUserError?: { message: string; status?: number } | null;
} = {}): MockSupabaseAuthControls {
  type Listener = (event: AuthChangeEvent, session: Session | null) => void;
  const listeners = new Set<Listener>();
  let unsubscribeCount = 0;
  let refreshCallCount = 0;
  const signOutCalls: Array<{ scope?: string }> = [];
  const signUpRedirectUrls: Array<string | undefined> = [];
  const resetRedirectUrls: Array<string | undefined> = [];
  let currentSession: Session | null = options.initialSession ?? null;
  let deferredResolver: ((val: { data: { session: Session | null }; error: null }) => void) | null =
    null;

  const auth = {
    async getSession() {
      if (options.deferGetSession) {
        return new Promise<{ data: { session: Session | null }; error: null }>((resolve) => {
          deferredResolver = resolve;
        });
      }
      return { data: { session: currentSession }, error: null };
    },
    onAuthStateChange(cb: Listener) {
      listeners.add(cb);
      return {
        data: {
          subscription: {
            id: 'sub-1',
            callback: cb,
            unsubscribe() {
              listeners.delete(cb);
              unsubscribeCount += 1;
            },
          },
        },
      };
    },
    async signInWithPassword({ email }: { email: string; password: string }) {
      if (options.signInResult?.error) {
        return { data: { user: null, session: null }, error: options.signInResult.error };
      }
      const nextSession = options.signInResult?.session ?? makeSession({ email });
      currentSession = nextSession;
      for (const cb of listeners) {
        cb('SIGNED_IN', nextSession);
      }
      return {
        data: { user: nextSession?.user ?? null, session: nextSession },
        error: null,
      };
    },
    async signUp({
      email,
      options: signUpOpts,
    }: {
      email: string;
      password: string;
      options?: { emailRedirectTo?: string };
    }) {
      signUpRedirectUrls.push(signUpOpts?.emailRedirectTo);
      if (options.signUpResult?.error) {
        return { data: { user: null, session: null }, error: options.signUpResult.error };
      }
      const session = options.signUpResult?.session ?? null;
      const user = options.signUpResult?.user ?? makeSession({ email }).user;
      if (session) {
        currentSession = session;
        for (const cb of listeners) {
          cb('SIGNED_IN', session);
        }
      }
      return { data: { user, session }, error: null };
    },
    async signOut(params?: { scope?: string }) {
      signOutCalls.push(params ?? {});
      currentSession = null;
      for (const cb of listeners) {
        cb('SIGNED_OUT', null);
      }
      return { error: null };
    },
    async resetPasswordForEmail(
      _email: string,
      params?: { redirectTo?: string },
    ) {
      resetRedirectUrls.push(params?.redirectTo);
      return { data: {}, error: options.resetPasswordError ?? null };
    },
    async updateUser(_attrs: { password?: string }) {
      if (options.updateUserError) {
        return { data: { user: null }, error: options.updateUserError };
      }
      const updatedUser = currentSession?.user ?? makeSession().user;
      for (const cb of listeners) {
        cb('USER_UPDATED', currentSession);
      }
      return { data: { user: updatedUser }, error: null };
    },
    async refreshSession() {
      refreshCallCount += 1;
      await new Promise((r) => setTimeout(r, 5));
      if (options.refreshResult?.error) {
        return { data: { session: null, user: null }, error: options.refreshResult.error };
      }
      if (options.refreshResult && options.refreshResult.session === null) {
        return { data: { session: null, user: null }, error: null };
      }
      const refreshed =
        options.refreshResult?.session ??
        makeSession({ accessToken: `jwt-refreshed-${refreshCallCount}` });
      currentSession = refreshed;
      for (const cb of listeners) {
        cb('TOKEN_REFRESHED', refreshed);
      }
      return { data: { session: refreshed, user: refreshed.user }, error: null };
    },
  };

  return {
    client: { auth } as unknown as SupabaseClient,
    emitAuthStateChange: (event, session) => {
      currentSession = session;
      for (const cb of listeners) {
        cb(event, session);
      }
    },
    getListenerCount: () => listeners.size,
    getUnsubscribeCount: () => unsubscribeCount,
    getRefreshCallCount: () => refreshCallCount,
    getSignOutCalls: () => signOutCalls,
    getSignUpRedirectUrls: () => signUpRedirectUrls,
    getResetRedirectUrls: () => resetRedirectUrls,
    resolvePendingGetSession: (session) => {
      currentSession = session;
      deferredResolver?.({ data: { session }, error: null });
    },
  };
}
