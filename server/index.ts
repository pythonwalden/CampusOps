import path from 'node:path';
import { serve } from '@hono/node-server';
import { openDb } from './db';
import { ensureSeed } from './seed';
import { todayStr } from './clock';
import { createApp } from './api/app';

const dbPath = process.env.DATABASE_PATH ?? path.resolve('data/campusops.sqlite');
const db = openDb(dbPath);
ensureSeed(db, todayStr());
const app = createApp({ db });
const port = Number(process.env.PORT ?? 3000);
serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? '127.0.0.1' }, (info) => {
  console.log(`CampusOps listening on port ${info.port}`);
});
