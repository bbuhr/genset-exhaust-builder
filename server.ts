import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createApiApp } from '@genset/api';

async function startServer() {
  const app = createApiApp({ mountRoot: false });
  const PORT = Number(process.env.PORT) || 3000;

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      configFile: path.resolve(import.meta.dirname, 'apps/web/vite.config.ts'),
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'apps/web/dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Exhaust CAD Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
