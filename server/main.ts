import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { server } from './index';

/**
 * Production entry (Render, any Node host): one process serves the built
 * game (dist/client), the accounts API and the Colyseus rooms on $PORT.
 */
const port = Number(process.env.PORT) || 2567;
const clientDir = path.resolve(process.cwd(), 'dist/client');
if (!fs.existsSync(path.join(clientDir, 'index.html'))) {
  console.error('[server] dist/client is missing: run `npm run build` first');
  process.exit(1);
}

const userExpress = server.options.express;
server.options.express = async (app) => {
  app.set('trust proxy', 1);
  app.get('/healthz', (_req, res) => {
    res.json({ ok: true });
  });
  await userExpress?.(app);
  // hashed assets can be cached for a long time; models and the page shouldn't be stale
  app.use('/assets', express.static(path.join(clientDir, 'assets'), { immutable: true, maxAge: '365d' }));
  app.use(express.static(clientDir, { maxAge: '1h' }));
  app.get('*all', (_req, res) => res.sendFile(path.join(clientDir, 'index.html')));
};

await server.listen(port);
console.log(`[server] Mosquito is up on port ${port}`);
