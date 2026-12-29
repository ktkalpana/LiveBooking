import http from 'node:http';
import { loadEnv } from './config/env.js';
import { closePool, getPool } from './config/db.js';
import { runMigrations } from './db/migrate.js';
import { createApp } from './app.js';
import { initSocketServer } from './sockets/index.js';
import { startHoldExpiryJob } from './jobs/holdExpiryJob.js';

async function main() {
  const env = loadEnv();
  const pool = getPool(env.databaseUrl);

  await runMigrations(pool);

  let io = null;
  const { app, services } = createApp({
    env,
    poolOverride: pool,
    getIo: () => io,
    enableRateLimit: env.nodeEnv !== 'test',
  });

  const httpServer = http.createServer(app);
  io = initSocketServer(httpServer, {
    clientOrigin: env.clientOrigin,
    jwtSecret: env.jwtSecret,
  });

  const expiryJob = startHoldExpiryJob(services.holdService, env.holdSweepIntervalMs);

  httpServer.listen(env.port, () => {
    console.log(`LiveBook API & Socket.io server listening on http://localhost:${env.port}`);
  });

  const shutdown = async (signal) => {
    console.log(`Received ${signal}, shutting down LiveBook server...`);
    expiryJob.stop();
    io.close();
    httpServer.close(async () => {
      await closePool();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch(async (error) => {
  console.error('Failed to start LiveBook server:', error.message);
  await closePool();
  process.exit(1);
});
