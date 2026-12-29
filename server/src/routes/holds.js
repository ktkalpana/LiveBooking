import { Router } from 'express';
import { AppError } from '../utils/validation.js';

export function createHoldsRouter({ holdService, authMiddleware, defaultTtlSeconds = 120 }) {
  const router = Router();

  router.use(authMiddleware.authenticate);

  router.get('/mine', async (req, res, next) => {
    try {
      const holds = await holdService.listUserActiveHolds(req.user.id);
      res.json({ holds });
    } catch (error) {
      next(error);
    }
  });

  router.post('/', async (req, res, next) => {
    try {
      let ttlSeconds = defaultTtlSeconds;
      if (req.body?.ttlSeconds !== undefined) {
        const parsed = Number(req.body.ttlSeconds);
        if (!Number.isInteger(parsed) || parsed < 5 || parsed > 300) {
          throw new AppError(
            400,
            'ttlSeconds must be an integer between 5 and 300 seconds',
            'INVALID_TTL'
          );
        }
        ttlSeconds = parsed;
      }

      const holds = await holdService.createSeatHolds({
        eventId: req.body?.eventId,
        seatIds: req.body?.seatIds,
        userId: req.user.id,
        ttlSeconds,
      });
      res.status(201).json({ holds });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/:id', async (req, res, next) => {
    try {
      const result = await holdService.releaseSeatHold({
        holdId: req.params.id,
        userId: req.user.id,
        isAdmin: req.user.role === 'admin',
      });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
