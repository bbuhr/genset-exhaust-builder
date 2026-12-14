import express from 'express';
import { checkSupabaseHealth } from './database/supabase.ts';
import { createApiRouter } from './routes.ts';
import { createServices, type ServicesBundle } from './services/index.ts';

export interface ApiAppOptions {
  mountRoot?: boolean;
  services?: ServicesBundle;
  healthCheck?: () => Promise<{
    configured: boolean;
    connected: boolean;
    restStatus?: number;
    restContentType?: string;
    keyKind?: string;
    urlShape?: {
      isHttps: boolean;
      isSupabaseCoHost: boolean;
      hasRootPathOnly: boolean;
    };
    errorCode?: string;
    technicalCode?: string;
  }>;
}

function buildCorsOrigin(requestOrigin: string | undefined): string {
  const configured = (process.env.CORS_ORIGIN ?? '*').trim();
  if (!configured || configured === '*') {
    return '*';
  }
  const allowed = configured
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (requestOrigin) {
    const normalized = requestOrigin.trim().replace(/\/+$/, '');
    if (allowed.includes(normalized)) {
      return requestOrigin;
    }
  }
  return allowed[0] ?? '*';
}

export function createApiApp(options: ApiAppOptions = {}): express.Express {
  const app = express();

  app.use((req, res, next) => {
    const allowOrigin = buildCorsOrigin(req.headers.origin);
    res.setHeader('Access-Control-Allow-Origin', allowOrigin);
    if (allowOrigin !== '*') {
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '5mb' }));

  const router = createApiRouter(
    options.services ?? createServices(),
    options.healthCheck ?? checkSupabaseHealth,
  );
  app.use('/api', router);
  app.use('/.netlify/functions/api', router);

  if (options.mountRoot) {
    app.use('/', router);
  }

  return app;
}

export { createRepositories } from './repositories/index.ts';
export { createServices } from './services/index.ts';
