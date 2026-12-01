import { Router } from 'express';
import type { Db } from 'mongodb';

/**
 * GET /health: is the API up, and can it reach the database?
 * Load balancers and Cloud Run use endpoints like this to decide whether
 * to send traffic to an instance.
 */
export function healthRouter(db: Db): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    try {
      // `ping` is the cheapest round trip to the server.
      await db.command({ ping: 1 });
      res.json({ status: 'ok', db: 'up' });
    } catch {
      res.status(503).json({ status: 'degraded', db: 'down' });
    }
  });

  return router;
}
