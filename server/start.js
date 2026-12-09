import http from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { defaultDbPath } from './db.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const host = process.env.TERRANOVA_HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4173);

const app = createApp({
  dbPath: defaultDbPath(),
  distDir: resolve(root, 'dist'),
  origin: process.env.TERRANOVA_ORIGIN || undefined,
  secureCookie: process.env.TERRANOVA_SECURE_COOKIE === '1',
});

const server = http.createServer(app.handler);
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
server.listen(port, host, () => {
  console.log(`Terranova escuchando en http://${host}:${port}`);
});

function shutdown() {
  server.close(() => {
    app.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
