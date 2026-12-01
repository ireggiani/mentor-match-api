import type { ObjectId } from 'mongodb';

/**
 * Shapes of the documents as they are STORED in MongoDB.
 *
 * These are deliberately separate from the Zod schemas in `src/schemas/`:
 * Zod describes what the API ACCEPTS (strings, user input), while these types
 * describe what the database HOLDS (ObjectIds, Dates, server-set fields).
 */

export type Role = 'student' | 'alumni';

/** Collection: `users`. Students and alumni share one collection, told apart by `role`. */
export interface UserDoc {
  /** MONGODB CONCEPT: every document has a unique `_id`. ObjectId is the default:
   *  12 bytes that embed a creation timestamp, so it is roughly time-ordered. */
  _id: ObjectId;
  name: string;
  /** Unique (enforced by an index, see setup.ts). Stored lowercase. */
  email: string;
  role: Role;
  /** MONGODB CONCEPT: arrays are first-class. No join table is needed for
   *  "user has many skills", and an index on an array field indexes every
   *  element (a "multikey" index). Stored lowercase for exact matching. */
  skills: string[];
  industry: string;
  graduationYear: number;
  bio?: string;
  createdAt: Date;
}

export type RequestStatus = 'open' | 'matched' | 'closed';

/** Collection: `requests`. A student asking alumni for help. */
export interface HelpRequestDoc {
  _id: ObjectId;
  /** MONGODB CONCEPT: a *reference* to another document (users._id).
   *  We reference instead of embedding the student because users change
   *  independently and a student can have many requests.
   *  Rule of thumb: embed what you always read together and what is bounded
   *  in size; reference what is shared, large, or grows without limit. */
  studentId: ObjectId;
  title: string;
  description: string;
  tags: string[];
  industry?: string;
  status: RequestStatus;
  /** Set when status becomes 'matched'. */
  matchedAlumniId?: ObjectId;
  createdAt: Date;
  updatedAt: Date;
}
