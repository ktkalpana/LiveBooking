import { Router } from 'express';

export function createBookingsRouter({ bookingService, authMiddleware }) {
  const router = Router();

  router.use(authMiddleware.authenticate);

  router.get('/mine', async (req, res, next) => {
    try {
      const bookings = await bookingService.listUserBookings(req.user.id);
      res.json({ bookings });
    } catch (error) {
      next(error);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const booking = await bookingService.getBookingById(req.params.id, req.user);
      res.json({ booking });
    } catch (error) {
      next(error);
    }
  });

  router.post('/', async (req, res, next) => {
    try {
      const booking = await bookingService.createBooking({
        eventId: req.body?.eventId,
        seatIds: req.body?.seatIds,
        holdIds: req.body?.holdIds,
        userId: req.user.id,
      });
      res.status(201).json({ booking });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
