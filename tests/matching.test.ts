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
  studentId = (await createUser(ctx.app, { role: 'student', skills: ['python'] }))._id;
});

describe('GET /requests/:id/matches', () => {
  it('ranks alumni by shared skills (3 pts each) plus same industry (2 pts)', async () => {
    const twoSkills = await createUser(ctx.app, { name: 'Two', skills: ['python', 'sql', 'go'], industry: 'retail' });
    const oneSkillSameIndustry = await createUser(ctx.app, { name: 'OneInd', skills: ['sql'], industry: 'finance' });
    const oneSkill = await createUser(ctx.app, { name: 'One', skills: ['python'], industry: 'retail' });
    await createUser(ctx.app, { name: 'None', skills: ['cooking'], industry: 'finance' });

    const r = await createHelpRequest(ctx.app, studentId, { tags: ['python', 'sql'], industry: 'finance' });
    const res = await request(ctx.app).get(`/requests/${r._id}/matches`);

    expect(res.status).toBe(200);
    expect(res.body.matches.map((m: { _id: string; score: number }) => [m._id, m.score])).toEqual([
      [twoSkills._id, 6],
      [oneSkillSameIndustry._id, 5],
      [oneSkill._id, 3],
      // "None" shares no skill, so the first $match stage filters them out.
    ]);
    expect(res.body.matches[0].matchedSkills.sort()).toEqual(['python', 'sql']);
  });

  it('never returns emails and ignores students with matching skills', async () => {
    await createUser(ctx.app, { skills: ['python'] });
    const r = await createHelpRequest(ctx.app, studentId, { tags: ['python'] });

    const { body } = await request(ctx.app).get(`/requests/${r._id}/matches`);
    expect(body.matches).toHaveLength(1); // the student also knows python, but isn't alumni
    expect(body.matches[0]).not.toHaveProperty('email');
  });

  it('respects the limit', async () => {
    for (let i = 0; i < 4; i++) await createUser(ctx.app, { skills: ['python'] });
    const r = await createHelpRequest(ctx.app, studentId, { tags: ['python'] });

    const { body } = await request(ctx.app).get(`/requests/${r._id}/matches?limit=2`);
    expect(body.matches).toHaveLength(2);
  });

  it('rejects tags that look like field paths ("$email")', async () => {
    const res = await request(ctx.app)
      .post('/requests')
      .send({ studentId, title: 'Sneaky', description: 'Trying to read emails via tags', tags: ['$email'] });
    expect(res.status).toBe(400);
  });
});
