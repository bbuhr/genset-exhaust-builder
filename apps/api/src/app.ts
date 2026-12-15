import express, { type NextFunction, type Request, type Response } from 'express';
import { checkSupabaseHealth } from './database/supabase.ts';
import type { RequestAuthContext, VerifyAccessTokenFn } from './middleware/auth.ts';
import { createApiRouter } from './routes.ts';
import type { ServicesBundle } from './services/index.ts';

export interface ApiAppOptions {
  mountRoot?: boolean;
  verifyAccessToken?: VerifyAccessTokenFn;
  createRequestServices?: (auth: RequestAuthContext) => ServicesBundle;
  healthCheck?: () => Promise<{
    configured: boolean;
    connected: boolean;
    errorCode?: string;
  }>;
}

export function isProductionCorsEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  const nodeEnv = (env.NODE_ENV ?? '').trim().toLowerCase();
  if (nodeEnv === 'production') {
    return true;
  }
  const netlifyContext = (env.CONTEXT ?? '').trim().toLowerCase();
  return env.NETLIFY === 'true' && netlifyContext === 'production';
}

function normalizeOrigin(rawOrigin: string): string | null {
  const trimmed = rawOrigin.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function buildCorsOrigin(
  requestOrigin: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (!requestOrigin) {
    return null;
  }

  const normalizedRequestOrigin = normalizeOrigin(requestOrigin);
  if (!normalizedRequestOrigin) {
    return null;
  }

  const configured = (env.CORS_ORIGIN ?? '').trim();
  const isProduction = isProductionCorsEnvironment(env);

  if (!configured) {
    return isProduction ? null : '*';
  }

  if (configured === '*') {
    return isProduction ? null : '*';
  }

  const allowed = configured
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry && entry !== '*')
    .map((entry) => normalizeOrigin(entry))
    .filter((entry): entry is string => entry !== null);

  if (allowed.includes(normalizedRequestOrigin)) {
    return normalizedRequestOrigin;
  }

  return null;
}

export function createApiApp(options: ApiAppOptions = {}): express.Express {
  const app = express();
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    const allowOrigin = buildCorsOrigin(req.headers.origin);
    if (allowOrigin !== '*') {
      res.setHeader('Vary', 'Origin');
    }
    if (allowOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowOrigin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '5mb' }));

  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      res.status(400).json({ message: 'Corpo JSON inválido.' });
      return;
    }
    next(err);
  });

  const router = createApiRouter({
    verifyAccessToken: options.verifyAccessToken,
    createRequestServices: options.createRequestServices,
    healthCheck: options.healthCheck ?? checkSupabaseHealth,
  });
  app.use('/api', router);
  app.use('/.netlify/functions/api', router);

  if (options.mountRoot) {
    app.use('/', router);
  }

  return app;
}

export { createRepositories } from './repositories/index.ts';
export { createServices } from './services/index.ts';
export {
  createAuthMiddleware,
  createSupabaseTokenVerifier,
  extractBearerToken,
  type AuthenticatedUser,
  type RequestAuthContext,
  type VerifyAccessTokenFn,
} from './middleware/auth.ts';
