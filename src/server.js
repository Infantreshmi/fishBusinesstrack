import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { openDatabase } from './db.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.DATA_DIR ?? path.join(root, 'data');
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';

const db = openDatabase(path.join(dataDir, 'fishtrack.db'));
const app = createApp({
  db,
  uploadsDir: path.join(dataDir, 'uploads'),
  publicDir: path.join(root, 'public'),
  config: { secureCookies: process.env.COOKIE_SECURE === '1' },
});

const server = http.createServer(app);
server.listen(port, host, () => {
  console.log(`FishTrack running at http://${host}:${port}`);
  console.log(`Data directory: ${dataDir}`);
});

const shutdown = () => {
  server.close(() => {
    db.close();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
