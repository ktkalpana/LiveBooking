import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function parsePositiveInt(value, fallback, name) {
  if (value === undefined || value === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

export function resolveAllowedOrigins(clientOrigin) {
  const raw = clientOrigin || 'http://localhost:5173';
  if (raw.trim() === '*') {
    return '*';
  }

  const origins = raw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  for (const host of [
    process.env.VERCEL_URL,
    process.env.VERCEL_BRANCH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ]) {
    if (host && typeof host === 'string') {
      const cleanHost = host.replace(/^https?:\/\//, '').trim();
      if (cleanHost) {
        origins.push(`https://${cleanHost}`);
      }
    }
  }

  return Array.from(new Set(origins));
}

export function loadEnv() {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret || jwtSecret.length < 16) {
    throw new Error('JWT_SECRET environment variable must be set (minimum 16 characters)');
  }

  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    port: parsePositiveInt(process.env.PORT, 4000, 'PORT'),
    databaseUrl:
      process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL || process.env.POSTGRES_URL || '',
    jwtSecret,
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '24h',
    clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
    holdTtlSeconds: parsePositiveInt(process.env.HOLD_TTL_SECONDS, 120, 'HOLD_TTL_SECONDS'),
    holdSweepIntervalMs: parsePositiveInt(
      process.env.HOLD_SWEEP_INTERVAL_MS,
      5000,
      'HOLD_SWEEP_INTERVAL_MS'
    ),
    bcryptRounds: parsePositiveInt(process.env.BCRYPT_ROUNDS, 10, 'BCRYPT_ROUNDS'),
  };
}
