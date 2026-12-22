import { z } from 'zod';
import { onlineCastInk } from './online-cast-ink-contract';
import { onlineCastId } from './online-cast-id';
import { onlineCastRichDocument } from './online-cast-rich';

export { onlineCastId } from './online-cast-id';
export const onlineCastHint = z.object({ id: onlineCastId }).strict();
export const onlineCastSnapshot = z.discriminatedUnion('status', [
  z.object({ status: z.literal('waiting') }).strict(),
  z.object({ status: z.literal('media'), generation: z.number().int().positive().safe(), blockId: onlineCastId, revision: z.number().int().nonnegative().safe(), itemId: onlineCastId, kind: z.enum(['file', 'video']), url: z.string().nullable() }).strict(),
  z.object({
    status: z.literal('presented'), generation: z.number().int().positive().safe(),
    blockId: onlineCastId, revision: z.number().int().nonnegative().safe(), questionId: onlineCastId,
    content: z.object({ stem: z.string(), prompt: z.string(), options: z.array(z.string()), stemRich: onlineCastRichDocument, promptRich: onlineCastRichDocument, optionsRich: z.array(onlineCastRichDocument).max(100) }).strict(),
    ink: onlineCastInk,
  }).strict(),
]).refine((value) => value.status === 'waiting' || (
  (value.status === 'media' && (value.kind === 'file' ? value.url === null : value.url !== null)) || (value.status === 'presented' && value.ink.generation === value.generation && value.ink.blockId === value.blockId &&
  value.ink.questionId === value.questionId && value.content.optionsRich.length === value.content.options.length && value.ink.strokes.every((stroke) =>
    !stroke.region.startsWith('option:') || Number(stroke.region.slice(7)) < value.content.options.length))
));
export type OnlineCastSnapshot = z.infer<typeof onlineCastSnapshot>;
