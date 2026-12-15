import type { SupabaseClient } from '@supabase/supabase-js';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { mapSupabaseError, PersistenceError } from '../database/errors.ts';
import { getSupabaseAdminClient } from '../database/supabase.ts';

export interface AuthenticatedUser {
  id: string;
  email?: string;
  role?: string;
}

export interface RequestAuthContext {
  user: AuthenticatedUser;
  accessToken: string;
}

export type VerifyAccessTokenFn = (token: string) => Promise<AuthenticatedUser>;

const requestAuthStore = new WeakMap<Request, RequestAuthContext>();

export function setRequestAuth(req: Request, auth: RequestAuthContext): void {
  requestAuthStore.set(req, auth);
}

export function getRequestAuth(req: Request): RequestAuthContext {
  const ctx = requestAuthStore.get(req);
  if (!ctx) {
    throw new PersistenceError(
      'UNAUTHORIZED',
      401,
      'Contexto de autenticação ausente na requisição.',
      'UNAUTHORIZED',
    );
  }
  return ctx;
}

export function extractBearerToken(headerValue: string | string[] | undefined): string | null {
  if (typeof headerValue !== 'string') {
    return null;
  }
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(trimmed);
  if (!match || !match[1]) {
    return null;
  }
  return match[1];
}

function isConnectivityOrTimeoutAuthError(err: unknown): boolean {
  const obj = (typeof err === 'object' && err !== null ? err : {}) as {
    name?: string;
    code?: string;
    status?: number;
    message?: string;
    cause?: { code?: string; message?: string };
  };
  const name = String(obj.name ?? '');
  const code = String(obj.code ?? obj.cause?.code ?? '');
  const status = typeof obj.status === 'number' ? obj.status : undefined;
  const msg = `${obj.message ?? ''} ${obj.cause?.message ?? ''}`.toLowerCase();

  if (
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    code === '57014' ||
    code === 'ETIMEDOUT' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'ECONNREFUSED' ||
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'ECONNRESET'
  ) {
    return true;
  }

  if (status === 0 || status === 502 || status === 503 || status === 504) {
    return true;
  }

  if (name === 'AuthRetryableFetchError' && (status === undefined || status >= 500 || status === 0)) {
    return true;
  }

  return (
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound') ||
    msg.includes('timeout') ||
    msg.includes('aborted')
  );
}

export function createSupabaseTokenVerifier(
  getAdminClient: () => SupabaseClient = getSupabaseAdminClient,
): VerifyAccessTokenFn {
  return async (token: string): Promise<AuthenticatedUser> => {
    const admin = getAdminClient();
    const { data, error } = await admin.auth.getUser(token);

    if (error) {
      const lowerMsg = String((error as { message?: string }).message ?? '').toLowerCase();
      if (lowerMsg.includes('invalid api key') || lowerMsg.includes('invalid key')) {
        throw new PersistenceError(
          'AUTH_INVALID',
          503,
          'Falha de configuração ao validar autenticação no Supabase.',
          'AUTH_INVALID',
        );
      }

      if (isConnectivityOrTimeoutAuthError(error)) {
        throw mapSupabaseError(error);
      }

      throw new PersistenceError(
        'UNAUTHORIZED',
        401,
        'Token de autenticação inválido ou expirado.',
        'UNAUTHORIZED',
      );
    }

    const user = data?.user;
    if (!user || typeof user.id !== 'string' || !user.id.trim()) {
      throw new PersistenceError(
        'UNAUTHORIZED',
        401,
        'Token de autenticação inválido ou expirado.',
        'UNAUTHORIZED',
      );
    }

    return {
      id: user.id,
      ...(typeof user.email === 'string' && user.email ? { email: user.email } : {}),
      ...(typeof user.role === 'string' && user.role ? { role: user.role } : {}),
    };
  };
}

export function createAuthMiddleware(
  verifyAccessToken: VerifyAccessTokenFn = createSupabaseTokenVerifier(),
): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      next(
        new PersistenceError(
          'UNAUTHORIZED',
          401,
          'Token de autenticação ausente ou inválido.',
          'UNAUTHORIZED',
        ),
      );
      return;
    }

    verifyAccessToken(token)
      .then((user) => {
        if (!user || typeof user.id !== 'string' || !user.id.trim()) {
          next(
            new PersistenceError(
              'UNAUTHORIZED',
              401,
              'Token de autenticação inválido ou expirado.',
              'UNAUTHORIZED',
            ),
          );
          return;
        }
        setRequestAuth(req, {
          user: {
            id: user.id,
            ...(user.email ? { email: user.email } : {}),
            ...(user.role ? { role: user.role } : {}),
          },
          accessToken: token,
        });
        next();
      })
      .catch(next);
  };
}
