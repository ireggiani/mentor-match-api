import { ObjectId } from 'mongodb';
import { z } from 'zod';

/**
 * A 24-character hex string, converted to a real ObjectId.
 *
 * Why the conversion matters: in MongoDB the string "65f0..." and the ObjectId
 * 65f0... are DIFFERENT values. { _id: "65f0..." } finds nothing if the
 * stored _id is an ObjectId. Converting once, here at the edge, means the
 * rest of the code always works with real ObjectIds.
 *
 * (ObjectId.isValid() alone also accepts any 12-character string, hence the regex.)
 */
export const objectIdSchema = z
  .string()
  .regex(/^[a-f\d]{24}$/i, 'Must be a 24-character hex ObjectId')
  .transform((value) => new ObjectId(value));

/** Route params like /users/:id */
export const idParamsSchema = z.object({ id: objectIdSchema });

/**
 * A normalized list of tags/skills: trimmed, lowercase, no duplicates.
 * Normalizing on write keeps queries simple: matching "Python" against
 * "python" needs no case-insensitive tricks, so plain index lookups work.
 *
 * SECURITY: tags only allow letters, digits and a few symbols. Among other
 * things this rules out a leading "$", which aggregation expressions treat as
 * a field path ("$email" means "the value of the email field"). The matching
 * pipeline also wraps user values in $literal; this is defense in depth.
 */
export const tagSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(40)
  .regex(/^[a-z0-9][a-z0-9 +#.\-]*$/, 'Tags may contain letters, digits, spaces and + # . -');

export const tagListSchema = z
  .array(tagSchema)
  .max(20)
  .transform((tags) => [...new Set(tags)]);

/** Query-string numbers arrive as strings, so z.coerce converts them. */
export const limitSchema = z.coerce.number().int().min(1).max(100).default(20);
