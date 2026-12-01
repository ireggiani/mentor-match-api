import type { Db, Document } from 'mongodb';
import { getCollections } from '../db/collections.ts';
import type { HelpRequestDoc } from '../db/types.ts';

/** Scoring weights, kept in one place so they're easy to explain and tune. */
export const SCORE = {
  perSharedSkill: 3,
  sameIndustry: 2,
} as const;

/** What GET /requests/:id/matches returns for each alumnus. */
export interface Match {
  _id: string;
  name: string;
  industry: string;
  graduationYear: number;
  bio?: string;
  matchedSkills: string[];
  score: number;
}

/**
 * Builds the aggregation pipeline that ranks alumni for a help request.
 *
 * MONGODB CONCEPT: an aggregation pipeline is a list of stages. Documents flow
 * through them in order, and each stage filters, reshapes, sorts or groups
 * them, like a Unix pipe or a chain of array methods (.filter().map().sort()),
 * but it runs inside the database, next to the data and its indexes.
 *
 * Score = 3 points per skill the alumnus shares with the request's tags
 *       + 2 points if they work in the request's industry.
 * Ties go to the more experienced alumnus (earlier graduation year).
 *
 * Exported separately from `findMatches` so tests and `npm run explain` can
 * inspect the exact pipeline that the API runs.
 */
export function buildMatchPipeline(
  request: Pick<HelpRequestDoc, 'tags' | 'industry'>,
  limit: number,
): Document[] {
  return [
    // 1. $match: filter FIRST, so the later stages process as few documents as
    //    possible. Only a $match at the start of a pipeline can use an index;
    //    this one uses `role_skills`. $in on an array field matches if ANY
    //    element of `skills` is in the list.
    {
      $match: {
        role: 'alumni',
        skills: { $in: request.tags },
      },
    },

    // 2. $set (an alias of $addFields): compute new fields per document.
    //    $setIntersection returns the elements both arrays have in common.
    //    $literal makes MongoDB treat the user-provided tags as plain values,
    //    never as expressions or "$field" paths.
    {
      $set: {
        matchedSkills: { $setIntersection: ['$skills', { $literal: request.tags }] },
      },
    },

    // 3. Compute the score from the field created in the previous stage.
    {
      $set: {
        score: {
          $add: [
            { $multiply: [{ $size: '$matchedSkills' }, SCORE.perSharedSkill] },
            request.industry
              ? { $cond: [{ $eq: ['$industry', { $literal: request.industry }] }, SCORE.sameIndustry, 0] }
              : 0,
          ],
        },
      },
    },

    // 4. Best matches first. _id as the last key makes the order deterministic.
    { $sort: { score: -1, graduationYear: 1, _id: 1 } },

    // 5. $sort followed by $limit is optimized into a "top-k" sort:
    //    MongoDB only keeps the best `limit` documents in memory, not all of them.
    { $limit: limit },

    // 6. $project: choose the output fields. This is an allow-list, so private
    //    fields like `email` never leave the database. Students see a mentor's
    //    profile, not their contact details, until a match is accepted.
    {
      $project: {
        name: 1,
        industry: 1,
        graduationYear: 1,
        bio: 1,
        matchedSkills: 1,
        score: 1,
      },
    },
  ];
}

export async function findMatches(
  db: Db,
  request: Pick<HelpRequestDoc, 'tags' | 'industry'>,
  limit: number,
): Promise<Match[]> {
  const { users } = getCollections(db);
  return users.aggregate<Match>(buildMatchPipeline(request, limit)).toArray();
}
