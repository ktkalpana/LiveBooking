import { Router } from 'express';

export function createEventsRouter({ eventService }) {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      const events = await eventService.listEvents({
        search: req.query?.search,
        category: req.query?.category,
      });
      res.json({ events });
    } catch (error) {
      next(error);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const event = await eventService.getEventById(req.params.id);
      res.json({ event });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
