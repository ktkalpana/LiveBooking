import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { getPool } from './config/db.js';
import { resolveAllowedOrigins } from './config/env.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createAuthService } from './services/authService.js';
import { createEventService } from './services/eventService.js';
import { createHoldService } from './services/holdService.js';
import { createBookingService } from './services/bookingService.js';
import { createHealthRouter } from './routes/health.js';
import { createAuthRouter } from './routes/auth.js';
import { createEventsRouter } from './routes/events.js';
import { createHoldsRouter } from './routes/holds.js';
import { createBookingsRouter } from './routes/bookings.js';
import { createAdminRouter } from './routes/admin.js';

export function createApp({
  env,
  poolOverride = null,
  getIo = () => null,
  enableRateLimit = true,
} = {}) {
  const app = express();
  app.set('trust proxy', 1);
  const resolvePool = () => poolOverride || getPool();
  const queryFn = (text, params) => resolvePool().query(text, params);

  const allowedOrigins = resolveAllowedOrigins(env.clientOrigin);
  const corsOrigin =
    Array.isArray(allowedOrigins) && allowedOrigins.length === 1
      ? allowedOrigins[0]
      : allowedOrigins;

  app.use(helmet());
  app.use(
    cors({
      origin: corsOrigin,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '100kb' }));

  const authMiddleware = createAuthMiddleware({
    jwtSecret: env.jwtSecret,
    queryFn,
  });

  const authService = createAuthService({
    jwtSecret: env.jwtSecret,
    jwtExpiresIn: env.jwtExpiresIn,
    bcryptRounds: env.bcryptRounds,
    queryFn,
  });

  const eventService = createEventService({
    poolOverride,
    getIo,
  });

  const holdService = createHoldService({
    poolOverride,
    getIo,
    defaultTtlSeconds: env.holdTtlSeconds,
  });

  const bookingService = createBookingService({
    poolOverride,
    getIo,
    onHoldExpiredDuringBooking: () => holdService.releaseExpiredHolds(),
  });

  app.use('/api/health', createHealthRouter({ poolOverride }));
  app.use(
    '/api/auth',
    createAuthRouter({ authService, authMiddleware, enableRateLimit })
  );
  app.use('/api/events', createEventsRouter({ eventService }));
  app.use(
    '/api/holds',
    createHoldsRouter({
      holdService,
      authMiddleware,
      defaultTtlSeconds: env.holdTtlSeconds,
    })
  );
  app.use('/api/bookings', createBookingsRouter({ bookingService, authMiddleware }));
  app.use(
    '/api/admin',
    createAdminRouter({ eventService, bookingService, holdService, authMiddleware })
  );

  app.use(notFoundHandler);
  app.use(errorHandler);

  return {
    app,
    services: {
      authService,
      eventService,
      holdService,
      bookingService,
    },
  };
}
