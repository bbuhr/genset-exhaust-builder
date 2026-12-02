import serverless from 'serverless-http';
import { createApiApp } from '../../src/server/app.ts';

const app = createApiApp({ mountRoot: true });

export const handler = serverless(app, {
  binary: [
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/octet-stream',
  ],
});
