import { MongoServerError } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureSchema } from '../src/db/setup.ts';
import { startTestApp, type TestContext } from './helpers.ts';

/**
 * These tests talk to the database directly, bypassing the API (and Zod),
 * to show that the database itself enforces the rules from src/db/setup.ts.
 */
let ctx: TestContext;
beforeAll(async () => {
  ctx = await startTestApp();
});
afterAll(() => ctx.stop());

describe('database-level schema', () => {
  it('the $jsonSchema validator rejects malformed documents (error 121)', async () => {
    const insertBad = ctx.db.collection('users').insertOne({ name: 'No email', role: 'wizard' });

    await expect(insertBad).rejects.toBeInstanceOf(MongoServerError);
    await expect(insertBad).rejects.toMatchObject({ code: 121 });
  });

  it('creates the expected indexes, and ensureSchema can run again safely', async () => {
    await ensureSchema(ctx.db); // second run: must not throw

    const userIndexes = (await ctx.db.collection('users').indexes()).map((i) => i.name);
    const requestIndexes = (await ctx.db.collection('requests').indexes()).map((i) => i.name);

    expect(userIndexes).toEqual(expect.arrayContaining(['_id_', 'email_unique', 'role_skills', 'role_createdAt']));
    expect(requestIndexes).toEqual(expect.arrayContaining(['_id_', 'status_createdAt', 'requests_text']));
  });
});
