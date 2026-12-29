import http from 'node:http';
import 'express';
import { loadEnv } from './config/env.js';
import { createApp } from './app.js';
import { initSocketServer } from './sockets/index.js';

const env = loadEnv();

let io = null;
const { app } = createApp({
  env,
  poolOverride: null,
  getIo: () => io,
  enableRateLimit: env.nodeEnv !== 'test',
});

const httpServer = http.createServer(app);
io = initSocketServer(httpServer, {
  clientOrigin: env.clientOrigin,
  jwtSecret: env.jwtSecret,
});

export default httpServer;
