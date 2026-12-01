import { Router } from 'express';
import { ObjectId, type Db, type Filter, type UpdateFilter } from 'mongodb';
import { getCollections } from '../db/collections.ts';
import type { HelpRequestDoc, RequestStatus } from '../db/types.ts';
import { HttpError } from '../lib/errors.ts';
import { afterCursorFilter, decodeCursor, encodeCursor } from '../lib/pagination.ts';
import { idParamsSchema } from '../schemas/common.ts';
import {
  createRequestSchema,
  listRequestsQuerySchema,
  matchesQuerySchema,
  updateRequestSchema,
} from '../schemas/request.ts';
import { findMatches } from '../services/matching.ts';

export function requestsRouter(db: Db): Router {
  const router = Router();
  const { users, requests } = getCollections(db);

  /** POST /requests: a student asks for help. */
  router.post('/', async (req, res) => {
    const input = createRequestSchema.parse(req.body);

    // MONGODB CONCEPT: no foreign keys. MongoDB doesn't check that studentId
    // points to an existing user, so the application has to. A projection of
    // just { role: 1 } keeps this check light.
    const student = await users.findOne({ _id: input.studentId }, { projection: { role: 1 } });
    if (!student) throw new HttpError(404, 'Student not found');
    if (student.role !== 'student') throw new HttpError(422, 'Only students can create help requests');

    const now = new Date();
    const doc: HelpRequestDoc = { _id: new ObjectId(), ...input, status: 'open', createdAt: now, updatedAt: now };
    await requests.insertOne(doc);

    res.status(201).json(doc);
  });

  /**
   * GET /requests?status=open&q=data+science&limit=20&cursor=...
   * Keyset pagination (see lib/pagination.ts), with optional full-text search.
   */
  router.get('/', async (req, res) => {
    const { status, q, limit, cursor } = listRequestsQuerySchema.parse(req.query);

    const filter: Filter<HelpRequestDoc> = { status };

    // MONGODB CONCEPT: $text searches the collection's text index. The search
    // string is plain text, not a query object, so it can't inject operators.
    if (q) filter.$text = { $search: q };

    if (cursor) Object.assign(filter, afterCursorFilter(decodeCursor(cursor)));

    // Ask for one extra document: if it exists, there is a next page.
    // This avoids a separate count query.
    const docs = await requests
      .find(filter)
      .sort({ createdAt: -1, _id: -1 }) // index: status_createdAt
      .limit(limit + 1)
      .toArray();

    const hasMore = docs.length > limit;
    const items = hasMore ? docs.slice(0, limit) : docs;
    const last = items.at(-1);

    res.json({ items, nextCursor: hasMore && last ? encodeCursor(last) : null });
  });

  /**
   * GET /requests/:id: the request plus a small summary of the student.
   *
   * MONGODB CONCEPT: $lookup is the aggregation stage for joins. It's handy,
   * but if a join runs on every hot read, consider embedding the needed fields
   * (e.g. a copy of the student's name) in the request document instead.
   */
  router.get('/:id', async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);

    const [request] = await requests
      .aggregate([
        { $match: { _id: id } },
        {
          $lookup: {
            from: 'users', // the collection to join
            localField: 'studentId', // field in requests
            foreignField: '_id', // field in users (indexed: _id)
            as: 'student', // output: an ARRAY of matching users
            // A sub-pipeline on the joined documents: only bring what we need
            // (and never the email).
            pipeline: [{ $project: { name: 1, industry: 1, graduationYear: 1 } }],
          },
        },
        // $lookup always yields an array. $unwind turns the single-element array
        // into a plain object. preserveNullAndEmptyArrays keeps the request even
        // if the student was deleted (student would then be missing).
        { $unwind: { path: '$student', preserveNullAndEmptyArrays: true } },
      ])
      .toArray();

    if (!request) throw new HttpError(404, 'Request not found');
    res.json(request);
  });

  /**
   * PATCH /requests/:id: change status (open -> matched -> closed).
   *
   * MONGODB CONCEPT: atomic conditional updates.
   * The naive version reads the request, checks its status in JS, then writes.
   * Two alumni accepting at the same moment could both pass the check.
   * Instead, the allowed *current* statuses go INTO THE FILTER:
   *   "update this request only if its status is still 'open'".
   * A single-document update in MongoDB is atomic, so only one write can win.
   * The other finds no match, and we answer 409 Conflict.
   */
  router.patch('/:id', async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const change = updateRequestSchema.parse(req.body);

    const allowedFrom: RequestStatus[] = change.status === 'matched' ? ['open'] : ['open', 'matched'];

    const update: UpdateFilter<HelpRequestDoc> = {
      // $set changes only the listed fields. The rest of the document stays
      // untouched. (Passing a plain object without operators would be an
      // error with updateOne/findOneAndUpdate.)
      $set: { status: change.status, updatedAt: new Date() },
    };

    if (change.status === 'matched') {
      const alumnus = await users.findOne({ _id: change.matchedAlumniId }, { projection: { role: 1 } });
      if (!alumnus || alumnus.role !== 'alumni') throw new HttpError(422, 'matchedAlumniId must be an existing alumnus');
      update.$set = { ...update.$set, matchedAlumniId: change.matchedAlumniId };
    }

    // returnDocument: 'after' returns the updated document. The default
    // ('before') returns it as it was before the update.
    const updated = await requests.findOneAndUpdate(
      { _id: id, status: { $in: allowedFrom } },
      update,
      { returnDocument: 'after' },
    );

    if (!updated) {
      // No match: either the request doesn't exist, or its status didn't allow
      // this change. One extra read tells the client which.
      const existing = await requests.findOne({ _id: id }, { projection: { status: 1 } });
      if (!existing) throw new HttpError(404, 'Request not found');
      throw new HttpError(409, `Cannot change status from '${existing.status}' to '${change.status}'`);
    }

    res.json(updated);
  });

  /** GET /requests/:id/matches?limit=10: ranked alumni suggestions. */
  router.get('/:id/matches', async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const { limit } = matchesQuerySchema.parse(req.query);

    const request = await requests.findOne({ _id: id }, { projection: { tags: 1, industry: 1 } });
    if (!request) throw new HttpError(404, 'Request not found');

    res.json({ requestId: id, matches: await findMatches(db, request, limit) });
  });

  return router;
}
