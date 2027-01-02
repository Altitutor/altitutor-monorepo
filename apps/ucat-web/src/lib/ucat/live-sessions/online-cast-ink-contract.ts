import { z } from 'zod';
import type { OnlineCastSnapshot } from './online-cast-contract';
import { onlineCastId } from './online-cast-id';

const coordinate = z.number().finite().min(0).max(1);
const point = z.object({ x: coordinate, y: coordinate }).strict();
const stroke = z.object({
  region: z.union([z.literal('stem'), z.literal('prompt'), z.string().regex(/^option:(0|[1-9][0-9]?)$/)]),
  tool: z.enum(['pen', 'highlighter', 'laser-dot', 'laser-trail']),
  colour: z.enum(['#2563eb', '#e11d48', '#16a34a', '#ef4444']),
  points: z.array(point).min(1).max(200),
}).strict();

export const onlineCastInk = z.object({
  generation: z.number().int().positive().safe(),
  blockId: onlineCastId,
  questionId: onlineCastId,
  strokes: z.array(stroke).max(200),
}).strict();
export type OnlineCastInk = z.infer<typeof onlineCastInk>;

export function visibleOnlineCastInk(
  access: 'checking' | 'available' | 'unavailable',
  snapshot: OnlineCastSnapshot | null,
  ink: unknown,
): OnlineCastInk['strokes'] {
  if (access !== 'available' || snapshot?.status !== 'presented') return [];
  const parsed = onlineCastInk.safeParse(ink);
  if (!parsed.success || parsed.data.generation !== snapshot.generation ||
      parsed.data.blockId !== snapshot.blockId || parsed.data.questionId !== snapshot.questionId) return [];
  if (parsed.data.strokes.some((item) => item.region.startsWith('option:') && Number(item.region.slice(7)) >= snapshot.content.options.length)) return [];
  return parsed.data.strokes;
}
