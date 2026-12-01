import { ObjectId } from 'mongodb';
import { HttpError } from './errors.ts';

/*
 * Two pagination styles are used in this project, on purpose:
 *
 * OFFSET (GET /users?page=3&limit=20) -> .skip(40).limit(20)
 *   + Simple, and you can jump to any page and show "page 3 of 12".
 *   - skip(N) still walks past N entries, so deep pages get slower.
 *   - If documents are inserted while someone pages, items shift between pages
 *     (duplicates or skipped items).
 *
 * KEYSET / CURSOR (GET /requests?cursor=...) -> "give me items after this one"
 *   + Every page costs the same: the index seeks straight to the cursor position.
 *   + Stable while new items arrive, which fits a feed of incoming requests.
 *   - No "jump to page 7", only next. Needs a unique, indexed sort key.
 *
 * The cursor is an opaque token for the client: base64url-encoded JSON of the
 * sort key of the last item returned (createdAt + _id).
 */

export interface Cursor {
  createdAt: Date;
  id: ObjectId;
}

export function encodeCursor(doc: { createdAt: Date; _id: ObjectId }): string {
  const json = JSON.stringify({ c: doc.createdAt.toISOString(), i: doc._id.toHexString() });
  return Buffer.from(json).toString('base64url');
}

export function decodeCursor(token: string): Cursor {
  try {
    const { c, i } = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
    const createdAt = new Date(c);
    if (Number.isNaN(createdAt.getTime()) || !ObjectId.isValid(i)) throw new Error('bad cursor');
    return { createdAt, id: new ObjectId(i) };
  } catch {
    throw new HttpError(400, 'Invalid cursor');
  }
}

/**
 * Builds the filter for "items that come AFTER the cursor" when sorting by
 * { createdAt: -1, _id: -1 } (newest first):
 *   older createdAt, OR same createdAt and smaller _id (the tie-breaker).
 */
export function afterCursorFilter(cursor: Cursor) {
  return {
    $or: [
      { createdAt: { $lt: cursor.createdAt } },
      { createdAt: cursor.createdAt, _id: { $lt: cursor.id } },
    ],
  };
}
