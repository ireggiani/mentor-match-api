import { Router } from 'express';
import { ObjectId, type Db, type Filter } from 'mongodb';
import { getCollections } from '../db/collections.ts';
import type { UserDoc } from '../db/types.ts';
import { HttpError } from '../lib/errors.ts';
import { idParamsSchema } from '../schemas/common.ts';
import { createUserSchema, listUsersQuerySchema } from '../schemas/user.ts';

/**
 * MONGODB CONCEPT: projections.
 * A projection tells the server which fields to return. `{ email: 0 }` means
 * "everything except email". Filtering fields in the database (not in JS)
 * also means less data sent over the network.
 */
const PUBLIC_USER_PROJECTION = { email: 0 } as const;

export function usersRouter(db: Db): Router {
  const router = Router();
  const { users } = getCollections(db);

  /** POST /users: create a student or alumnus. */
  router.post('/', async (req, res) => {
    const input = createUserSchema.parse(req.body);

    // We create the _id ourselves (instead of letting the driver do it) so we
    // can return the full document without reading it back.
    const doc: UserDoc = { _id: new ObjectId(), ...input, createdAt: new Date() };

    // If the email is taken, the unique index rejects this insert with error
    // 11000, and the error handler turns that into a 409. No check-then-insert race.
    await users.insertOne(doc);

    res.status(201).json(doc);
  });

  /** GET /users?role=alumni&page=1&limit=20: offset pagination (see lib/pagination.ts). */
  router.get('/', async (req, res) => {
    const { role, page, limit } = listUsersQuerySchema.parse(req.query);

    // `Filter<UserDoc>` type checks the query: a typo like { rol: 'x' } won't compile.
    const filter: Filter<UserDoc> = role ? { role } : {};

    // The page of items and the total count are independent, so run them in parallel.
    const [items, total] = await Promise.all([
      users
        .find(filter, { projection: PUBLIC_USER_PROJECTION })
        .sort({ createdAt: -1, _id: -1 }) // index: role_createdAt (when role is given)
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      // countDocuments runs a real query. On huge collections exact counts get
      // expensive, and estimatedDocumentCount() (metadata only, no filter) is
      // the cheap alternative.
      users.countDocuments(filter),
    ]);

    res.json({ items, page, limit, total, totalPages: Math.ceil(total / limit) });
  });

  /** GET /users/:id */
  router.get('/:id', async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);

    // Lookups by _id always use the automatic, unique `_id_` index.
    const user = await users.findOne({ _id: id }, { projection: PUBLIC_USER_PROJECTION });
    if (!user) throw new HttpError(404, 'User not found');

    res.json(user);
  });

  return router;
}
