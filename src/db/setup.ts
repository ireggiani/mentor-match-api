import type { Db, Document, IndexDescription } from 'mongodb';
import { COLLECTION_NAMES } from './collections.ts';

/**
 * Makes sure collections, validation rules and indexes exist.
 * It is idempotent (safe to run on every startup), which keeps this small
 * project free of a migration tool. A bigger app would use migrations so
 * index builds on large collections can be planned and monitored.
 */
export async function ensureSchema(db: Db): Promise<void> {
  await ensureCollection(db, COLLECTION_NAMES.users, usersValidator);
  await ensureCollection(db, COLLECTION_NAMES.requests, requestsValidator);

  await db.collection(COLLECTION_NAMES.users).createIndexes(userIndexes);
  await db.collection(COLLECTION_NAMES.requests).createIndexes(requestIndexes);
}

/* -------------------------------------------------------------------------- */
/*  Schema validation                                                         */
/* -------------------------------------------------------------------------- */

/*
 * MONGODB CONCEPT: "schemaless" doesn't have to mean "no schema".
 *
 * MongoDB doesn't require documents in a collection to share a shape, but you
 * can attach a $jsonSchema validator and the server rejects writes that don't
 * match (error code 121, "Document failed validation").
 *
 * We validate twice, on purpose:
 *   1. Zod (src/schemas) at the API edge gives friendly 400 errors for user input.
 *   2. $jsonSchema in the database is a safety net against bugs, scripts, or
 *      other services writing bad data straight to the collection.
 *
 * The DB rules are intentionally looser than Zod's (types and required fields,
 * no string lengths), so business rules live in one place: the app.
 */

const usersValidator: Document = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['name', 'email', 'role', 'skills', 'industry', 'graduationYear', 'createdAt'],
    properties: {
      name: { bsonType: 'string' },
      email: { bsonType: 'string' },
      role: { enum: ['student', 'alumni'] },
      skills: { bsonType: 'array', items: { bsonType: 'string' } },
      industry: { bsonType: 'string' },
      graduationYear: { bsonType: 'int' },
      bio: { bsonType: 'string' },
      createdAt: { bsonType: 'date' },
    },
  },
};

const requestsValidator: Document = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['studentId', 'title', 'description', 'tags', 'status', 'createdAt', 'updatedAt'],
    properties: {
      studentId: { bsonType: 'objectId' },
      title: { bsonType: 'string' },
      description: { bsonType: 'string' },
      tags: { bsonType: 'array', minItems: 1, items: { bsonType: 'string' } },
      industry: { bsonType: 'string' },
      status: { enum: ['open', 'matched', 'closed'] },
      matchedAlumniId: { bsonType: 'objectId' },
      createdAt: { bsonType: 'date' },
      updatedAt: { bsonType: 'date' },
    },
  },
};

async function ensureCollection(db: Db, name: string, validator: Document): Promise<void> {
  const exists = await db.listCollections({ name }, { nameOnly: true }).hasNext();
  const options = { validator, validationLevel: 'strict', validationAction: 'error' } as const;

  if (!exists) {
    // Collections are normally created implicitly on first insert. We create
    // it explicitly so the validator is in place before any data arrives.
    await db.createCollection(name, options);
  } else {
    // collMod updates the validator of an existing collection.
    await db.command({ collMod: name, ...options });
  }
}

/* -------------------------------------------------------------------------- */
/*  Indexes                                                                   */
/* -------------------------------------------------------------------------- */

/*
 * MONGODB CONCEPT: indexes.
 *
 * Without an index, MongoDB answers a query with a COLLSCAN: it reads every
 * document. An index is a sorted structure (a B-tree) over some fields, which
 * lets the server jump to matching documents (IXSCAN) and return them already
 * sorted.
 *
 * Every index has a cost: it uses RAM and disk, and it slows down every
 * insert/update that touches indexed fields. So each index below exists for a
 * specific query, named in its comment. Run `npm run explain` to see them used.
 *
 * Field order in a compound index follows the ESR rule:
 *   Equality fields first, then Sort fields, then Range fields.
 */

const userIndexes: IndexDescription[] = [
  {
    // Query: "does this email already exist?", and a hard uniqueness guarantee.
    // Checking in app code before inserting is racy: two requests can pass the
    // check at the same time. A unique index makes the *database* reject the
    // duplicate (error 11000), which we turn into HTTP 409.
    key: { email: 1 },
    name: 'email_unique',
    unique: true,
  },
  {
    // Query: the matching pipeline's first stage,
    //   { role: 'alumni', skills: { $in: [...tags] } }
    // `skills` is an array, so this is a *multikey* index: one index entry per
    // skill per user. Equality on role, then $in on skills: both use the index.
    key: { role: 1, skills: 1 },
    name: 'role_skills',
  },
  {
    // Query: GET /users?role=alumni, newest first (offset pagination).
    // ESR: role (equality) -> createdAt, _id (sort). The index returns documents
    // already in order, so there is no in-memory SORT stage.
    // Trade-off: GET /users with NO role filter can't use this index for its
    // sort (role is the first field). For an admin-style list that's fine;
    // `npm run explain` shows the difference.
    key: { role: 1, createdAt: -1, _id: -1 },
    name: 'role_createdAt',
  },
];

const requestIndexes: IndexDescription[] = [
  {
    // Query: GET /requests?status=open, newest first (keyset pagination).
    // ESR again: status (equality) -> createdAt, _id (sort + cursor range).
    // `_id` is the tie-breaker so the order is total: two requests created
    // in the same millisecond still have a stable, unique position.
    key: { status: 1, createdAt: -1, _id: -1 },
    name: 'status_createdAt',
  },
  {
    // Query: GET /requests?q=data+science (full-text search).
    // A text index tokenizes and stems words ("careers" matches "career").
    // A collection can have only ONE text index, so it covers all searchable
    // fields at once, with weights for how much each field counts in the score.
    //
    // `status: 1` in front makes it a *compound* text index. `npm run explain`
    // showed why: with a text-only index, searching "career" read every
    // matching request of ANY status (~1,600 docs) only to keep 21 open ones.
    // With the prefix, the index only covers the requested status. The catch:
    // every $text query must now include an equality match on status. That's
    // fine here, because GET /requests always has one (default 'open').
    //
    // (Atlas Search is the more powerful option on Atlas: fuzzy matching,
    // autocomplete, facets. A text index works everywhere, including tests.)
    key: { status: 1, title: 'text', description: 'text', tags: 'text' },
    name: 'requests_text',
    weights: { title: 5, tags: 3, description: 1 },
    default_language: 'english',
  },
];
