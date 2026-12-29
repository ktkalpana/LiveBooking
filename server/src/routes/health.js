import { Router } from 'express';
import { getPool } from '../config/db.js';

export function createHealthRouter({ poolOverride = null } = {}) {
  const router = Router();

  router.get('/', async (_req, res, next) => {
    try {
      const pool = poolOverride || getPool();
      await pool.query('SELECT 1');
      res.json({
        status: 'ok',
        database: 'connected',
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
