import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createUser, startTestApp, type TestContext } from './helpers.ts';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await startTestApp();
});
afterAll(() => ctx.stop());
beforeEach(() => ctx.reset());

describe('POST /users', () => {
  it('creates a user and normalizes email, skills and industry', async () => {
    const res = await request(ctx.app)
      .post('/users')
      .send({
        name: 'Ana',
        email: '  Ana@Example.com ',
        role: 'alumni',
        skills: ['Python', 'python', ' SQL '],
        industry: 'Technology',
        graduationYear: 2018,
      });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      email: 'ana@example.com',
      skills: ['python', 'sql'],
      industry: 'technology',
    });
    expect(res.body._id).toMatch(/^[a-f\d]{24}$/);
  });

  it('rejects invalid input with 400 and lists the issues', async () => {
    const res = await request(ctx.app).post('/users').send({ name: '', email: 'nope', role: 'teacher' });
    expect(res.status).toBe(400);
    expect(res.body.issues.map((i: { path: string }) => i.path)).toEqual(
      expect.arrayContaining(['name', 'email', 'role']),
    );
  });

  it('requires alumni to have at least one skill', async () => {
    const res = await request(ctx.app)
      .post('/users')
      .send({ name: 'Bo', email: 'bo@example.com', role: 'alumni', skills: [], industry: 'x', graduationYear: 2010 });
    expect(res.status).toBe(400);
  });

  it('returns 409 for a duplicate email (unique index), even with different casing', async () => {
    await createUser(ctx.app, { email: 'dup@example.com' });
    const res = await request(ctx.app)
      .post('/users')
      .send({ name: 'Dup', email: 'DUP@example.com', role: 'student', industry: 'x', graduationYear: 2027 });
    expect(res.status).toBe(409);
    expect(res.body.details).toEqual({ email: 'dup@example.com' });
  });
});

describe('GET /users', () => {
  it('paginates with page/limit, filters by role, and hides emails', async () => {
    for (let i = 0; i < 5; i++) await createUser(ctx.app, { role: 'alumni' });
    await createUser(ctx.app, { role: 'student', skills: [] });

    const page1 = await request(ctx.app).get('/users?role=alumni&limit=2&page=1');
    const page3 = await request(ctx.app).get('/users?role=alumni&limit=2&page=3');

    expect(page1.body).toMatchObject({ total: 5, totalPages: 3, page: 1 });
    expect(page1.body.items).toHaveLength(2);
    expect(page3.body.items).toHaveLength(1);
    expect(page1.body.items[0]).not.toHaveProperty('email');
  });
});

describe('GET /users/:id', () => {
  it('returns 400 for a malformed id and 404 for an unknown one', async () => {
    expect((await request(ctx.app).get('/users/not-an-id')).status).toBe(400);
    expect((await request(ctx.app).get('/users/000000000000000000000000')).status).toBe(404);
  });
});
