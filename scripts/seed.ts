/**
 * Fills the database with realistic-looking fake data:
 *   npm run seed            (uses MONGODB_URI / DB_NAME from .env)
 *
 * WARNING: drops the database first. Never point this at production.
 *
 * The data is generated with a seeded random generator, so every run produces
 * the same documents, and `npm run explain` numbers are reproducible.
 */
import { ObjectId } from 'mongodb';
import { config } from '../src/config.ts';
import { connect } from '../src/db/client.ts';
import { getCollections } from '../src/db/collections.ts';
import { ensureSchema } from '../src/db/setup.ts';
import type { HelpRequestDoc, UserDoc } from '../src/db/types.ts';

const COUNTS = { alumni: 2_000, students: 400, requests: 5_000 };

// Skills grouped by industry, so generated profiles look plausible.
const SKILLS_BY_INDUSTRY: Record<string, string[]> = {
  technology: ['javascript', 'typescript', 'python', 'react', 'node.js', 'cloud', 'devops', 'system design', 'sql'],
  'data science': ['python', 'statistics', 'machine learning', 'sql', 'data visualization', 'r', 'llms'],
  finance: ['financial modeling', 'excel', 'accounting', 'investment banking', 'risk', 'sql'],
  healthcare: ['clinical research', 'public health', 'healthcare policy', 'biostatistics', 'nursing'],
  design: ['ux research', 'figma', 'product design', 'branding', 'accessibility'],
  marketing: ['seo', 'content strategy', 'growth', 'branding', 'analytics', 'copywriting'],
  education: ['curriculum design', 'teaching', 'edtech', 'research', 'grant writing'],
};
const GENERAL_SKILLS = ['interviewing', 'resume review', 'negotiation', 'leadership', 'public speaking', 'networking'];
const INDUSTRIES = Object.keys(SKILLS_BY_INDUSTRY);
const FIRST = ['Ana', 'Ben', 'Chen', 'Divya', 'Elif', 'Femi', 'Grace', 'Hugo', 'Ines', 'Jun', 'Kofi', 'Lucia', 'Mateo', 'Nadia', 'Omar', 'Priya'];
const LAST = ['Garcia', 'Smith', 'Nguyen', 'Okafor', 'Rossi', 'Kim', 'Silva', 'Novak', 'Haddad', 'Brown', 'Ito', 'Mensah'];
const TITLE_TEMPLATES = [
  'How do I get my first job in {industry}?',
  'Advice on a career change into {industry}',
  'Looking for feedback on my {skill} portfolio',
  'What does a typical day in {industry} look like?',
  'Preparing for {skill} interviews',
  'Is a master\'s degree worth it for {industry}?',
];

// mulberry32: a tiny deterministic PRNG. Same seed, same data, every run.
let seed = 42;
function random(): number {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
const pickSome = <T>(items: readonly T[], min: number, max: number): T[] => {
  const n = min + Math.floor(random() * (max - min + 1));
  return [...new Set(Array.from({ length: n }, () => pick(items)))];
};
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000 - Math.floor(random() * 86_400_000));

function makeUser(role: UserDoc['role'], i: number): UserDoc {
  const industry = pick(INDUSTRIES);
  const first = pick(FIRST);
  const last = pick(LAST);
  const thisYear = new Date().getFullYear();
  return {
    _id: new ObjectId(),
    name: `${first} ${last}`,
    email: `${first}.${last}.${role}${i}@example.com`.toLowerCase(),
    role,
    skills:
      role === 'alumni'
        ? [...pickSome(SKILLS_BY_INDUSTRY[industry]!, 2, 5), ...pickSome(GENERAL_SKILLS, 0, 2)]
        : pickSome(SKILLS_BY_INDUSTRY[industry]!, 0, 2),
    industry,
    graduationYear: role === 'alumni' ? 1990 + Math.floor(random() * (thisYear - 1990)) : thisYear + Math.floor(random() * 4),
    createdAt: daysAgo(Math.floor(random() * 365)),
  };
}

function makeRequest(student: UserDoc): HelpRequestDoc {
  const industry = pick(INDUSTRIES);
  const tags = [...pickSome(SKILLS_BY_INDUSTRY[industry]!, 1, 3), ...pickSome(GENERAL_SKILLS, 0, 1)];
  const title = pick(TITLE_TEMPLATES).replace('{industry}', industry).replace('{skill}', tags[0]!);
  // Most requests are closed (old), a fair share matched, the newest are open.
  const roll = random();
  const status = roll < 0.25 ? 'open' : roll < 0.45 ? 'matched' : 'closed';
  const createdAt = daysAgo(Math.floor(random() * 180));
  return {
    _id: new ObjectId(),
    studentId: student._id,
    title,
    description: `I'm a student interested in ${industry}. I'd appreciate guidance on ${tags.join(', ')}.`,
    tags,
    industry,
    status,
    createdAt,
    updatedAt: createdAt,
  };
}

const { client, db } = await connect(config.mongoUri, config.dbName);
try {
  console.log(`Seeding "${config.dbName}" at ${config.mongoUri.replace(/\/\/[^@]*@/, '//***@')}`);
  await db.dropDatabase();
  await ensureSchema(db);
  const { users, requests } = getCollections(db);

  const alumni = Array.from({ length: COUNTS.alumni }, (_, i) => makeUser('alumni', i));
  const students = Array.from({ length: COUNTS.students }, (_, i) => makeUser('student', i));

  // MONGODB CONCEPT: insertMany sends documents in batches, far faster than
  // thousands of insertOne calls. `ordered: false` lets the server keep going
  // past individual failures and insert in parallel.
  await users.insertMany([...alumni, ...students], { ordered: false });
  await requests.insertMany(
    Array.from({ length: COUNTS.requests }, () => makeRequest(pick(students))),
    { ordered: false },
  );

  console.log(`Inserted ${COUNTS.alumni} alumni, ${COUNTS.students} students, ${COUNTS.requests} requests.`);
} finally {
  await client.close();
}
