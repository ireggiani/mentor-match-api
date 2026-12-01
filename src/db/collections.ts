import type { Db } from 'mongodb';
import type { HelpRequestDoc, UserDoc } from './types.ts';

export const COLLECTION_NAMES = {
  users: 'users',
  requests: 'requests',
} as const;

/**
 * Typed handles to our collections.
 *
 * `db.collection<UserDoc>('users')` doesn't validate anything at runtime;
 * it only tells TypeScript what the documents look like, so filters,
 * updates and results are type checked.
 */
export function getCollections(db: Db) {
  return {
    users: db.collection<UserDoc>(COLLECTION_NAMES.users),
    requests: db.collection<HelpRequestDoc>(COLLECTION_NAMES.requests),
  };
}
