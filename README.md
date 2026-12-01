# mentor-match-api

A small REST API that connects **students asking for career help** with **alumni who can give it**.
Students post help requests ("How do I break into data science?"), alumni list their skills and
industry, and the API ranks the best mentors for each request with a MongoDB aggregation pipeline.

I built it as a project to start learning MongoDB's workflow: schema design, aggregation, indexing,
and checking query plans with `explain()`. The code is commented as a learning resource. Look for
`MONGODB CONCEPT:` comments in the source.

**Stack:** Node.js 24 · TypeScript · Express 5 · MongoDB (official driver, no ODM) · Zod ·
Vitest + Supertest + mongodb-memory-server · Docker · Atlas / Cloud Run ready

---

## Quick start

```bash
npm install
cp .env.example .env
npm run db:up        # MongoDB 8 in Docker on localhost:27017
npm run seed         # 2,000 alumni, 400 students, 5,000 requests (deterministic)
npm run dev          # http://localhost:3000
npm run explain      # see how MongoDB executes the main queries
npm test             # 22 tests against a real in-memory mongod; no setup needed
```

Requires Node.js ≥ 22.18. There is no build step: Node runs the TypeScript sources directly
([type stripping](https://nodejs.org/api/typescript.html)), and `npm run typecheck` runs the compiler.

`requests.http` has a ready-made call for every endpoint (VS Code REST Client extension).

## API

| Method  | Path                                  | Description                                                |
| ------- | ------------------------------------- | ---------------------------------------------------------- |
| `GET`   | `/health`                             | API and database status (pings MongoDB)                    |
| `POST`  | `/users`                              | Create a student or alumnus                                |
| `GET`   | `/users?role=&page=&limit=`           | List users: **offset** pagination                          |
| `GET`   | `/users/:id`                          | One user (email hidden)                                    |
| `POST`  | `/requests`                           | A student creates a help request                           |
| `GET`   | `/requests?status=&q=&limit=&cursor=` | List requests: **keyset** pagination + full-text search    |
| `GET`   | `/requests/:id`                       | One request, with the student joined via `$lookup`         |
| `PATCH` | `/requests/:id`                       | `open → matched → closed`, as an atomic conditional update |
| `GET`   | `/requests/:id/matches?limit=`        | Ranked alumni suggestions                                  |

Errors are JSON: `400` invalid input (with per-field issues), `404`, `409` (duplicate email or
invalid status transition), `422` (valid input that breaks a business rule).

## Data model

Two collections. Help requests **reference** the student by `_id` instead of embedding them,
because users change independently and one student can have many requests.

```js
// users
{ _id, name, email, role: "student" | "alumni", skills: ["python", "sql"],
  industry: "data science", graduationYear: 2015, bio?, createdAt }

// requests
{ _id, studentId, title, description, tags: ["python", "interviewing"], industry?,
  status: "open" | "matched" | "closed", matchedAlumniId?, createdAt, updatedAt }
```

- **Skills and tags are arrays.** No join table is needed, and an index on an array field
  (a _multikey_ index) indexes every element.
- **Values are normalized on write** (trimmed, lowercase, de-duplicated), so matching uses
  plain index lookups instead of case-insensitive regexes.
- **Validation happens twice.** Zod validates at the API edge and returns friendly 400 errors.
  A `$jsonSchema` validator on each collection makes the database reject malformed documents
  from any source, such as scripts or bugs (see `tests/schema.test.ts`).

## How matching works

`GET /requests/:id/matches` runs an aggregation pipeline on `users`
([src/services/matching.ts](src/services/matching.ts)):

```
$match    role = alumni AND skills ∈ request.tags     ← uses the role_skills index
$set      matchedSkills = skills ∩ request.tags       ($setIntersection)
$set      score = 3 × |matchedSkills| + 2 if same industry
$sort     score ↓, graduationYear ↑ (more experienced first)
$limit    N                                           ← $sort + $limit = top-k sort, low memory
$project  allow-list of public fields                 ← email never leaves the database
```

The filter comes first so that only candidates sharing at least one skill reach the scoring
stages. User-supplied tags are wrapped in `$literal` and checked by a regex, so a tag like
`"$email"` can't be interpreted as a field path.

## Indexes, and why each one exists

Each index serves a specific query. Compound indexes follow the **ESR rule**
(Equality → Sort → Range). Numbers come from `npm run explain` on the seeded data:

| Collection | Index                                           | Serves                               | Result                                                      |
| ---------- | ----------------------------------------------- | ------------------------------------ | ----------------------------------------------------------- |
| users      | `{ email: 1 }` unique                           | Duplicate-email protection on insert | Rejected by the DB (11000 → 409), no check-then-insert race |
| users      | `{ role: 1, skills: 1 }` multikey               | Matching pipeline's `$match`         | IXSCAN instead of scanning 2,400 users                      |
| users      | `{ role: 1, createdAt: -1, _id: -1 }`           | `GET /users?role=…` newest first     | 20 keys → 20 docs → 20 returned, no in-memory sort          |
| requests   | `{ status: 1, createdAt: -1, _id: -1 }`         | `GET /requests` feed + keyset cursor | 21 keys → 21 docs → 21 returned                             |
| requests   | `{ status: 1, title/description/tags: "text" }` | `GET /requests?q=…`                  | See below                                                   |

**With and without an index:** the first page of open requests examines **21** documents with
`status_createdAt`. Forcing a collection scan (`hint({ $natural: 1 })`) reads all **5,000** and
sorts them in memory.

**Using explain() to improve an index:** the first version had a plain text index. `explain`
showed that searching "career" read **1,604** documents of every status to return 21 open ones.
Adding `status` as an equality prefix (a compound text index) brought that down to **200**.
The trade-off: every text search must now filter on a status, which `GET /requests` always does.

**A trade-off I kept:** `GET /users` without a role filter can't use `role_createdAt` for its
sort, so it does a collection scan plus an in-memory sort (visible in `npm run explain`). For an
admin-style list of a few thousand users that's fine. If it became a hot path, a
`{ createdAt: -1, _id: -1 }` index would fix it, at the cost of slower writes.

## Design decisions

- **Native driver instead of Mongoose.** I wanted to work with MongoDB's own query language and
  pipelines, not an abstraction over them. Typed collections (`Collection<UserDoc>`) plus Zod
  cover most of what Mongoose's models would give. On a team that already uses Mongoose, its
  middleware and population features would make sense.
- **Two pagination styles, intentional.** Offset pagination (`skip/limit`) for users lets you jump
  to any page, but deep pages get slower and results shift when data changes. Keyset pagination
  for requests (an opaque cursor of `createdAt + _id`) costs the same at any depth and stays
  stable while new requests arrive, which suits a feed.
- **Atomic status transitions.** `PATCH /requests/:id` puts the allowed current status in the
  update filter (`{ _id, status: 'open' }`). Single-document updates are atomic, so if two alumni
  accept at once, exactly one wins and the other gets `409` (tested in
  `tests/requests.test.ts`).
- **Privacy by projection.** Emails are excluded in the database query, not deleted afterwards
  in JavaScript.
- **Testable by design.** `createApp(db)` receives the database handle, so tests run against a
  real in-memory `mongod` (real indexes, validators and text search) without any mocks.

## Where to find each MongoDB concept

| Concept                                                             | File                                                                                             |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Connection pooling, one client per process                          | [src/db/client.ts](src/db/client.ts)                                                             |
| Embedding vs referencing, ObjectId, arrays                          | [src/db/types.ts](src/db/types.ts)                                                               |
| `$jsonSchema` validation, all indexes (ESR, multikey, unique, text) | [src/db/setup.ts](src/db/setup.ts)                                                               |
| String vs ObjectId, input normalization, operator injection         | [src/schemas/common.ts](src/schemas/common.ts)                                                   |
| Projections, `countDocuments`, duplicate key handling               | [src/routes/users.ts](src/routes/users.ts), [src/lib/errors.ts](src/lib/errors.ts)               |
| `$text`, keyset pagination, `$lookup`, `findOneAndUpdate`           | [src/routes/requests.ts](src/routes/requests.ts), [src/lib/pagination.ts](src/lib/pagination.ts) |
| Aggregation pipeline                                                | [src/services/matching.ts](src/services/matching.ts)                                             |
| `insertMany` bulk loading                                           | [scripts/seed.ts](scripts/seed.ts)                                                               |
| `explain()` and reading query plans                                 | [scripts/explain.ts](scripts/explain.ts)                                                         |

## Deployment (MongoDB Atlas + Google Cloud Run)

1. **Atlas:** create a free M0 cluster, a database user, and copy the connection string
   (Connect → Drivers). Under Network Access, allow the IPs that need to connect.
2. **Store the connection string as a secret** (it contains a password):
   ```bash
   printf '%s' 'mongodb+srv://…' | gcloud secrets create mongodb-uri --data-file=-
   ```
3. **Deploy** from the repo root (Cloud Build uses the `Dockerfile`):
   ```bash
   gcloud run deploy mentor-match-api --source . --region us-central1 \
     --allow-unauthenticated \
     --set-env-vars DB_NAME=mentor_match \
     --set-secrets MONGODB_URI=mongodb-uri:latest
   ```
   Indexes and validators are created on startup. The app handles Cloud Run's `SIGTERM` by
   draining requests and closing the connection pool.

> Cloud Run has no fixed outbound IP by default, so a demo usually needs `0.0.0.0/0` in the Atlas
> IP allow-list. In production, you'd route egress through a static IP (Cloud NAT) or use
> private networking instead.

## To do ideas, maybe

- **Semantic matching with Atlas Vector Search:** store embeddings of request descriptions and
  alumni bios, then combine `$vectorSearch` similarity with the current skill score. Mentors
  would be found by meaning, not only exact tags.
- **Authentication:** take `studentId` from the session instead of the request body, and only let
  the matched alumnus accept a request.
- **Notifications** when a request is matched, using change streams or an email provider.
- **Observability:** structured logging with pino, request IDs, and slow-query alerts.
