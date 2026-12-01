import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHelpRequest, createUser, startTestApp, type TestContext } from './helpers.ts';

let ctx: TestContext;
let studentId: string;

beforeAll(async () => {
  ctx = await startTestApp();
});
afterAll(() => ctx.stop());
beforeEach(async () => {
  await ctx.reset();
  studentId = (await createUser(ctx.app, { role: 'student', skills: [], graduationYear: 2027 }))._id;
});

describe('POST /requests', () => {
  it('creates an open request', async () => {
    const created = await createHelpRequest(ctx.app, studentId);
    expect(created).toMatchObject({ status: 'open', tags: ['python', 'statistics'], studentId });
  });

  it('checks the referenced student exists and is a student (no foreign keys in MongoDB)', async () => {
    const alumnus = await createUser(ctx.app);
    const base = { title: 'Help', description: 'Some long enough description', tags: ['x'] };

    const unknown = await request(ctx.app).post('/requests').send({ ...base, studentId: '000000000000000000000000' });
    const notStudent = await request(ctx.app).post('/requests').send({ ...base, studentId: alumnus._id });

    expect(unknown.status).toBe(404);
    expect(notStudent.status).toBe(422);
  });
});

describe('GET /requests (keyset pagination + search)', () => {
  it('walks every page exactly once, newest first', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await createHelpRequest(ctx.app, studentId, { title: `Request ${i}` }))._id);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const res: request.Response = await request(ctx.app)
        .get('/requests')
        .query({ limit: 2, ...(cursor ? { cursor } : {}) });
      seen.push(...res.body.items.map((r: { _id: string }) => r._id));
      cursor = res.body.nextCursor;
    } while (cursor);

    expect(seen).toEqual(ids.reverse());
  });

  it('filters by status', async () => {
    const r = await createHelpRequest(ctx.app, studentId);
    await createHelpRequest(ctx.app, studentId);
    await request(ctx.app).patch(`/requests/${r._id}`).send({ status: 'closed' });

    const closed = await request(ctx.app).get('/requests?status=closed');
    expect(closed.body.items.map((x: { _id: string }) => x._id)).toEqual([r._id]);
  });

  it('full-text search uses stemming ("careers" finds "career")', async () => {
    await createHelpRequest(ctx.app, studentId, { title: 'Career change into UX design', tags: ['ux'] });
    await createHelpRequest(ctx.app, studentId, { title: 'Learning Rust', tags: ['rust'] });

    const res = await request(ctx.app).get('/requests?q=careers');
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].title).toBe('Career change into UX design');
  });

  it('rejects a tampered cursor', async () => {
    expect((await request(ctx.app).get('/requests?cursor=garbage')).status).toBe(400);
  });
});

describe('GET /requests/:id', () => {
  it('joins the student with $lookup, without exposing their email', async () => {
    const r = await createHelpRequest(ctx.app, studentId);
    const res = await request(ctx.app).get(`/requests/${r._id}`);

    expect(res.status).toBe(200);
    expect(res.body.student).toMatchObject({ _id: studentId, graduationYear: 2027 });
    expect(res.body.student).not.toHaveProperty('email');
  });
});

describe('PATCH /requests/:id (atomic status transitions)', () => {
  it('open -> matched -> closed', async () => {
    const alumnus = await createUser(ctx.app);
    const r = await createHelpRequest(ctx.app, studentId);

    const matched = await request(ctx.app)
      .patch(`/requests/${r._id}`)
      .send({ status: 'matched', matchedAlumniId: alumnus._id });
    expect(matched.body).toMatchObject({ status: 'matched', matchedAlumniId: alumnus._id });

    const closed = await request(ctx.app).patch(`/requests/${r._id}`).send({ status: 'closed' });
    expect(closed.body.status).toBe('closed');
  });

  it('returns 409 for an invalid transition and 404 for an unknown request', async () => {
    const alumnus = await createUser(ctx.app);
    const r = await createHelpRequest(ctx.app, studentId);
    await request(ctx.app).patch(`/requests/${r._id}`).send({ status: 'closed' });

    const reopen = await request(ctx.app)
      .patch(`/requests/${r._id}`)
      .send({ status: 'matched', matchedAlumniId: alumnus._id });
    expect(reopen.status).toBe(409);

    const missing = await request(ctx.app).patch('/requests/000000000000000000000000').send({ status: 'closed' });
    expect(missing.status).toBe(404);
  });

  it('only one of two simultaneous matches wins', async () => {
    const [a, b] = [await createUser(ctx.app), await createUser(ctx.app)];
    const r = await createHelpRequest(ctx.app, studentId);

    const results = await Promise.all(
      [a, b].map((alumnus) =>
        request(ctx.app).patch(`/requests/${r._id}`).send({ status: 'matched', matchedAlumniId: alumnus._id }),
      ),
    );

    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
  });
});
