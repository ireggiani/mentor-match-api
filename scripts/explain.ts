/**
 * Shows HOW MongoDB executes the API's main queries:
 *   npm run seed && npm run explain
 *
 * MONGODB CONCEPT: explain().
 * Any query or aggregation can be "explained". MongoDB returns the plan it
 * chose (which index, which stages) and, with 'executionStats', what it
 * actually did. The numbers to look at:
 *
 *   keysExamined  index entries read
 *   docsExamined  documents read from disk/cache
 *   returned      documents sent back
 *
 * A healthy query has keysExamined ≈ docsExamined ≈ returned. If docsExamined
 * is far larger than returned, the server is reading data only to throw it
 * away: you're missing an index, or the index doesn't fit the query.
 *
 * Stage names you'll see:
 *   IXSCAN    walks an index                    (good)
 *   COLLSCAN  reads every document              (bad on big collections)
 *   FETCH     loads full documents for index hits
 *   SORT      sorts in memory (the index couldn't provide the order)
 *   TEXT_*    text-index search stages
 */
import type { Document } from 'mongodb';
import { config } from '../src/config.ts';
import { connect } from '../src/db/client.ts';
import { getCollections } from '../src/db/collections.ts';
import { buildMatchPipeline } from '../src/services/matching.ts';

const { client, db } = await connect(config.mongoUri, config.dbName);
const { users, requests } = getCollections(db);

try {
  if ((await requests.estimatedDocumentCount()) === 0) {
    console.log('The database is empty. Run `npm run seed` first.');
    process.exit(1);
  }

  const sample = await requests.findOne({ status: 'open' });
  const sampleUser = await users.findOne({}, { projection: { email: 1 } });
  const matchPipeline = buildMatchPipeline({ tags: sample!.tags, industry: sample!.industry }, 10);
  const firstOpenPage = () => requests.find({ status: 'open' }).sort({ createdAt: -1, _id: -1 }).limit(21);

  const cases: Array<[string, Promise<Document>]> = [
    ['GET /requests (first page of open requests)', firstOpenPage().explain('executionStats')],
    [
      'same query, index disabled with hint({ $natural: 1 })',
      firstOpenPage().hint({ $natural: 1 }).explain('executionStats'),
    ],
    [
      'GET /requests?q=career (text search)',
      requests
        .find({ status: 'open', $text: { $search: 'career' } })
        .sort({ createdAt: -1, _id: -1 })
        .limit(21)
        .explain('executionStats'),
    ],
    [
      `GET /requests/:id/matches (tags: ${sample!.tags.join(', ')})`,
      users.aggregate(matchPipeline).explain('executionStats'),
    ],
    [
      'GET /users?role=alumni (page 1)',
      users.find({ role: 'alumni' }).sort({ createdAt: -1, _id: -1 }).limit(20).explain('executionStats'),
    ],
    [
      'GET /users (no role filter: the index cannot provide the sort)',
      users.find({}).sort({ createdAt: -1, _id: -1 }).limit(20).explain('executionStats'),
    ],
    [
      'Duplicate-email check on insert (unique index)',
      users.find({ email: sampleUser!.email }).explain('executionStats'),
    ],
  ];

  for (const [label, explainPromise] of cases) {
    const summary = summarize(await explainPromise);
    console.log(`\n▶ ${label}`);
    console.log(`  plan:      ${summary.stages}`);
    console.log(`  index:     ${summary.indexes.join(', ') || '(none)'}`);
    console.log(
      `  examined:  ${summary.keysExamined} keys, ${summary.docsExamined} docs  ->  returned ${summary.returned}  (${summary.ms} ms)`,
    );
  }
  console.log();
} finally {
  await client.close();
}

/* ---------------------------------------------------------------------------
 * Explain output differs between find() and aggregate(), and between MongoDB
 * versions (newer servers may nest the plan under `queryPlan`). These helpers
 * dig out the parts we print.
 * ------------------------------------------------------------------------- */

function summarize(explain: Document) {
  const section = findSection(explain);
  const rootPlan = section?.queryPlanner?.winningPlan ?? {};
  const plan = rootPlan.queryPlan ?? rootPlan;
  const stats = section?.executionStats ?? {};
  const stages: string[] = [];
  const indexes: string[] = [];
  walk(plan, stages, indexes);
  return {
    stages: stages.join(' <- ') || '(unknown)',
    indexes: [...new Set(indexes)],
    keysExamined: stats.totalKeysExamined ?? '?',
    docsExamined: stats.totalDocsExamined ?? '?',
    returned: stats.nReturned ?? '?',
    ms: stats.executionTimeMillis ?? '?',
  };
}

/** Find the object holding `queryPlanner` (top level, or inside an aggregation's $cursor stage). */
function findSection(node: unknown): Document | undefined {
  if (!node || typeof node !== 'object') return undefined;
  if ('queryPlanner' in node) return node as Document;
  for (const value of Object.values(node)) {
    const found = findSection(value);
    if (found) return found;
  }
  return undefined;
}

/** Collect stage names from the root of the plan down to the leaves. */
function walk(node: Document | undefined, stages: string[], indexes: string[]) {
  if (!node) return;
  if (node.stage) stages.push(node.stage);
  if (node.indexName) indexes.push(node.indexName);
  if (node.inputStage) walk(node.inputStage, stages, indexes);
  for (const child of node.inputStages ?? []) walk(child, stages, indexes);
}
