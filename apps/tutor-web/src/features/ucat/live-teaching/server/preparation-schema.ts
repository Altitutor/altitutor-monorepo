import { z } from 'zod'

const resourceIdSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)

export const placementSchema = z.union([
  z.object({ lesson_id: z.string().uuid() }).strict(),
  z.object({
    resource_kind: z.enum(['learning-module', 'question', 'stem', 'set', 'mock', 'skill-trainer']),
    resource_id: resourceIdSchema,
  }).strict(),
])
