import { MongoClient, type Db } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '../src/app.ts';
import { ensureSchema } from '../src/db/setup.ts';

/**
 * Starts a real `mongod` process in memory (mongodb-memory-server), so tests
 * exercise real queries, indexes and validators with no external database.
 * Each test file gets its own server, so files can run in parallel.
 */
export async function startTestApp() {
  const mongod = await MongoMemoryServer.create();
  const client = await MongoClient.connect(mongod.getUri());
  const db = client.db('test');
  await ensureSchema(db);
  const app = createApp(db);

  return {
    app,
    db,
    /** Empty the collections but keep validators and indexes. */
    async reset() {
      await Promise.all([db.collection('users').deleteMany({}), db.collection('requests').deleteMany({})]);
    },
    async stop() {
      await client.close();
      await mongod.stop();
    },
  };
}

let counter = 0;

export async function createUser(app: Express, overrides: Record<string, unknown> = {}) {
  counter += 1;
  const res = await request(app)
    .post('/users')
    .send({
      name: `User ${counter}`,
      email: `user${counter}@example.com`,
      role: 'alumni',
      skills: ['python'],
      industry: 'technology',
      graduationYear: 2015,
      ...overrides,
    });
  if (res.status !== 201) throw new Error(`createUser failed: ${JSON.stringify(res.body)}`);
  return res.body as { _id: string } & Record<string, unknown>;
}

export async function createHelpRequest(app: Express, studentId: string, overrides: Record<string, unknown> = {}) {
  const res = await request(app)
    .post('/requests')
    .send({
      studentId,
      title: 'Breaking into data science',
      description: 'I would love advice on moving from economics into data science.',
      tags: ['python', 'statistics'],
      ...overrides,
    });
  if (res.status !== 201) throw new Error(`createHelpRequest failed: ${JSON.stringify(res.body)}`);
  return res.body as { _id: string } & Record<string, unknown>;
}

export type TestContext = Awaited<ReturnType<typeof startTestApp>>;
export type { Db };
