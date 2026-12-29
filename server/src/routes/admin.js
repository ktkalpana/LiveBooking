import { Router } from 'express';

export function createAdminRouter({
  eventService,
  bookingService,
  holdService,
  authMiddleware,
}) {
  const router = Router();

  router.use(authMiddleware.authenticate, authMiddleware.requireRole('admin'));

  router.get('/overview', async (_req, res, next) => {
    try {
      const overview = await bookingService.getAdminOverview();
      res.json(overview);
    } catch (error) {
      next(error);
    }
  });

  router.get('/bookings', async (req, res, next) => {
    try {
      const bookings = await bookingService.listAllBookingsAdmin({
        eventId: req.query?.eventId || null,
      });
      res.json({ bookings });
    } catch (error) {
      next(error);
    }
  });

  router.post('/events', async (req, res, next) => {
    try {
      const event = await eventService.createEvent(req.body, req.user.id);
      res.status(201).json({ event });
    } catch (error) {
      next(error);
    }
  });

  router.put('/events/:id', async (req, res, next) => {
    try {
      const event = await eventService.updateEvent(req.params.id, req.body);
      res.json({ event });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/events/:id', async (req, res, next) => {
    try {
      const result = await eventService.deleteEvent(req.params.id);
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.post('/holds/sweep', async (_req, res, next) => {
    try {
      const released = await holdService.releaseExpiredHolds();
      res.json({ releasedCount: released.length });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
