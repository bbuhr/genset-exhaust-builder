import express from 'express';
import { initDatabase } from './db.ts';
import { apiRouter } from './routes.ts';

export interface ApiAppOptions {
  mountRoot?: boolean;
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
  initDatabase();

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
  app.use('/api', apiRouter);
  app.use('/.netlify/functions/api', apiRouter);

  if (options.mountRoot) {
    app.use('/', apiRouter);
  }

  return app;
}
