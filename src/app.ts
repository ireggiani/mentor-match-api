import express, { type RequestHandler } from 'express';
import type { Db } from 'mongodb';
import { errorHandler, notFound } from './lib/errors.ts';
import { healthRouter } from './routes/health.ts';
import { requestsRouter } from './routes/requests.ts';
import { usersRouter } from './routes/users.ts';

/**
 * Builds the Express app around a database handle.
 *
 * The app receives `db` instead of connecting by itself (dependency injection).
 * That's what makes it testable: tests pass an in-memory MongoDB
 * (mongodb-memory-server), production passes Atlas, and no route changes.
 */
export function createApp(db: Db) {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  if (process.env.NODE_ENV !== 'test') app.use(requestLogger);

  app.use('/health', healthRouter(db));
  app.use('/users', usersRouter(db));
  app.use('/requests', requestsRouter(db));

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

/**
 * Minimal structured logging: one JSON line per request. Platforms like
 * Google Cloud Logging parse JSON lines into searchable fields. A real
 * service would use a library like pino.
 */
const requestLogger: RequestHandler = (req, res, next) => {
  const start = performance.now();
  res.on('finish', () => {
    console.log(
      JSON.stringify({
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        ms: Math.round(performance.now() - start),
      }),
    );
  });
  next();
};
