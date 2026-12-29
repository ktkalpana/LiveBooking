import pg from 'pg';
import { attachDatabasePool } from '@vercel/functions';

const { Pool } = pg;

let activePool = null;

/**
 * Creates or returns the shared PostgreSQL connection pool.
 * @param {string} [connectionString]
 * @returns {import('pg').Pool}
 */
export function getPool(connectionString) {
  if (activePool) {
    return activePool;
  }

  const connStr =
    connectionString ||
    process.env.DATABASE_URL_POOLED ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL;
  if (!connStr) {
    throw new Error('DATABASE_URL environment variable is not set');
  }

  activePool = new Pool({
    connectionString: connStr,
    max: process.env.VERCEL ? 10 : 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });

  if (process.env.VERCEL) {
    attachDatabasePool(activePool);
  }

  activePool.on('error', (err) => {
    console.error('Unexpected PostgreSQL pool error:', err.message);
  });

  return activePool;
}

/**
 * Allows tests to inject a dedicated pool or custom pg-compatible test pool.
 * @param {import('pg').Pool | null} pool
 */
export function setPool(pool) {
  activePool = pool;
}

/**
 * Executes a single parameterized SQL query.
 * @param {string} text
 * @param {Array} [params]
 * @returns {Promise<import('pg').QueryResult>}
 */
export function query(text, params = []) {
  return getPool().query(text, params);
}

/**
 * Runs an async callback inside a PostgreSQL transaction with automatic commit/rollback.
 * @template T
 * @param {(client: import('pg').PoolClient) => Promise<T>} fn
 * @param {import('pg').Pool} [poolOverride]
 * @returns {Promise<T>}
 */
export async function withTransaction(fn, poolOverride = null) {
  const pool = poolOverride || getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Failed to rollback transaction:', rollbackError.message);
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Gracefully closes the active pool.
 */
export async function closePool() {
  if (activePool) {
    const poolToClose = activePool;
    activePool = null;
    await poolToClose.end();
  }
}
