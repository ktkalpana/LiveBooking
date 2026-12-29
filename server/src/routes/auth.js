import { Router } from 'express';
import rateLimit from 'express-rate-limit';

export function createAuthRouter({ authService, authMiddleware, enableRateLimit = true }) {
  const router = Router();

  const authLimiter = enableRateLimit
    ? rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 40,
        standardHeaders: true,
        legacyHeaders: false,
        message: {
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many authentication attempts. Please try again later.',
          },
        },
      })
    : (_req, _res, next) => next();

  router.post('/register', authLimiter, async (req, res, next) => {
    try {
      const result = await authService.register({
        name: req.body?.name,
        email: req.body?.email,
        password: req.body?.password,
      });
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post('/login', authLimiter, async (req, res, next) => {
    try {
      const result = await authService.login({
        email: req.body?.email,
        password: req.body?.password,
      });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get('/me', authMiddleware.authenticate, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
