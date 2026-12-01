import { z } from 'zod';
import { limitSchema, tagListSchema } from './common.ts';

const currentYear = new Date().getFullYear();

/** POST /users body */
export const createUserSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    email: z.string().trim().toLowerCase().pipe(z.email()),
    role: z.enum(['student', 'alumni']),
    skills: tagListSchema.default([]),
    industry: z.string().trim().toLowerCase().min(1).max(60),
    // Future years are allowed for students who haven't graduated yet.
    graduationYear: z.number().int().min(1950).max(currentYear + 6),
    bio: z.string().trim().max(1000).optional(),
  })
  .refine((user) => user.role !== 'alumni' || user.skills.length > 0, {
    message: 'Alumni need at least one skill to be matchable',
    path: ['skills'],
  });

export type CreateUserInput = z.infer<typeof createUserSchema>;

/** GET /users query string */
export const listUsersQuerySchema = z.object({
  role: z.enum(['student', 'alumni']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: limitSchema,
});
