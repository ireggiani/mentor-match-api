import type { ErrorRequestHandler, RequestHandler } from 'express';
import { MongoServerError } from 'mongodb';
import { ZodError } from 'zod';

/** An error that already knows its HTTP status. Throw it from any route. */
export class HttpError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const notFound: RequestHandler = (_req, _res, next) => {
  next(new HttpError(404, 'Route not found'));
};

/**
 * Turns every thrown error into a JSON response.
 * Express 5 forwards errors from async handlers here automatically,
 * so routes can just `throw` without try/catch.
 */
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'Invalid input',
      issues: err.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    });
    return;
  }

  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...(err.details ? { details: err.details } : {}) });
    return;
  }

  // MONGODB CONCEPT: error code 11000 = duplicate key, raised by a unique index.
  // `keyValue` says which value collided, e.g. { email: 'ana@example.com' }.
  if (err instanceof MongoServerError && err.code === 11000) {
    res.status(409).json({ error: 'Already exists', details: err.keyValue });
    return;
  }

  // Malformed JSON body (raised by express.json()).
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Malformed JSON body' });
    return;
  }

  // Anything else is a bug or an outage: log it, but don't leak internals.
  // (Error 121, "Document failed validation", lands here too: it means the
  // app tried to write something the $jsonSchema validator rejected.)
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
};
