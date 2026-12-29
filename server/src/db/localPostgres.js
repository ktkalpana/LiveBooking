import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';
import EmbeddedPostgres from 'embedded-postgres';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const { Client } = pg;

function parseDbConfig() {
  const connStr =
    process.env.DATABASE_URL || 'postgresql://livebook:livebook_dev_password@localhost:5432/livebook';
  const parsed = new URL(connStr);

  return {
    connectionString: connStr,
    host: parsed.hostname || 'localhost',
    port: Number(parsed.port) || 5432,
    user: decodeURIComponent(parsed.username || 'livebook'),
    password: decodeURIComponent(parsed.password || 'livebook_dev_password'),
    database: parsed.pathname.replace(/^\//, '') || 'livebook',
  };
}

async function isPortOpen(cfg) {
  const client = new Client({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: 'postgres',
    connectionTimeoutMillis: 1500,
  });

  try {
    await client.connect();
    await client.end();
    return true;
  } catch {
    await client.end().catch(() => {});
    return false;
  }
}

async function ensureDatabases(cluster, names) {
  const client = cluster.getPgClient('postgres', '127.0.0.1');
  await client.connect();
  try {
    for (const dbName of names) {
      const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
      if (exists.rowCount === 0) {
        await cluster.createDatabase(dbName);
        console.log(`[postgres] Created database "${dbName}"`);
      }
    }
  } finally {
    await client.end();
  }
}

export async function startLocalPostgres() {
  const cfg = parseDbConfig();

  if (await isPortOpen(cfg)) {
    console.log(`[postgres] PostgreSQL is already accepting connections on ${cfg.host}:${cfg.port}`);
    return { external: true, cluster: null, config: cfg };
  }

  const databaseDir = path.resolve(__dirname, '../../../.pgdata');
  const cluster = new EmbeddedPostgres({
    databaseDir,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    persistent: true,
    onLog: (msg) => {
      const text = String(msg || '').trim();
      if (text) console.log(`[postgres] ${text}`);
    },
    onError: (err) => {
      console.error('[postgres]', err);
    },
  });

  const pgVersionPath = path.join(databaseDir, 'PG_VERSION');
  if (!fs.existsSync(pgVersionPath)) {
    console.log(`[postgres] Initializing PostgreSQL 16 cluster at ${databaseDir}...`);
    await cluster.initialise();
  }

  console.log(`[postgres] Starting PostgreSQL 16 on 127.0.0.1:${cfg.port}...`);
  await cluster.start();

  const dbs = Array.from(new Set([cfg.database, `${cfg.database}_test`]));
  await ensureDatabases(cluster, dbs);

  console.log(`[postgres] Ready on postgresql://${cfg.user}:***@127.0.0.1:${cfg.port}/${cfg.database}`);
  return { external: false, cluster, config: cfg };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  let activeCluster = null;

  startLocalPostgres()
    .then(({ external, cluster }) => {
      activeCluster = cluster;
      if (external) {
        process.exit(0);
      }
      // Keep process alive while PostgreSQL serves requests
      setInterval(() => {}, 60000);
    })
    .catch((err) => {
      console.error('[postgres] Failed to start local PostgreSQL:', err);
      process.exit(1);
    });

  const shutdown = async () => {
    if (activeCluster) {
      await activeCluster.stop().catch(() => {});
    }
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
