import { z } from 'zod';
import { limitSchema, objectIdSchema, tagListSchema } from './common.ts';

/** POST /requests body */
export const createRequestSchema = z.object({
  // In a real app this would come from the authenticated session, not the body.
  studentId: objectIdSchema,
  title: z.string().trim().min(3).max(140),
  description: z.string().trim().min(10).max(5000),
  tags: tagListSchema.refine((tags) => tags.length > 0, 'At least one tag is required'),
  industry: z.string().trim().toLowerCase().min(1).max(60).optional(),
});

export type CreateRequestInput = z.infer<typeof createRequestSchema>;

/**
 * PATCH /requests/:id body. Allowed status changes:
 *
 *   open ──► matched ──► closed
 *     └───────────────────▲
 *
 * A discriminated union lets Zod require `matchedAlumniId` only when the new
 * status is 'matched'. Which transitions are legal *from the current status*
 * is enforced atomically in the database (see routes/requests.ts).
 */
export const updateRequestSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('matched'), matchedAlumniId: objectIdSchema }),
  z.object({ status: z.literal('closed') }),
]);

/** GET /requests query string */
export const listRequestsQuerySchema = z.object({
  status: z.enum(['open', 'matched', 'closed']).default('open'),
  q: z.string().trim().min(1).max(200).optional(),
  limit: limitSchema,
  cursor: z.string().optional(),
});

/** GET /requests/:id/matches query string */
export const matchesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
