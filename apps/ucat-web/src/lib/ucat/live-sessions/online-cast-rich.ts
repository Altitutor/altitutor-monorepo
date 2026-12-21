import { z } from 'zod';

const kinds = ['doc', 'paragraph', 'heading', 'text', 'bulletList', 'orderedList', 'listItem', 'blockquote', 'hardBreak', 'horizontalRule', 'table', 'tableRow', 'tableCell', 'tableHeader', 'inlineMath', 'blockMath'] as const;
const markKinds = ['bold', 'italic', 'underline', 'strike', 'code', 'superscript', 'subscript'] as const;
const mark = z.object({ type: z.enum(markKinds) }).strict();
const attributes = z.object({ level: z.number().int().min(1).max(6).optional(), latex: z.string().max(4096).optional(), colspan: z.number().int().min(1).max(20).optional(), rowspan: z.number().int().min(1).max(20).optional() }).strict();
const shallow = z.object({ type: z.enum(kinds), text: z.string().max(16000).optional(), marks: z.array(mark).max(7).optional(), attrs: attributes.optional(), content: z.array(z.unknown()).max(256).optional() }).strict();
export type OnlineCastRichNode = { type: typeof kinds[number]; text?: string; marks?: z.infer<typeof mark>[]; attrs?: z.infer<typeof attributes>; content?: OnlineCastRichNode[] };

export function parseOnlineCastRich(input: unknown): OnlineCastRichNode | null {
  let count = 0;
  let characters = 0;
  function visit(value: unknown, depth: number): OnlineCastRichNode | null {
    count += 1;
    if (count > 1024 || depth > 16) return null;
    const parsed = shallow.safeParse(value);
    if (!parsed.success) return null;
    const { content, ...node } = parsed.data;
    characters += (node.text?.length ?? 0) + (node.attrs?.latex?.length ?? 0);
    if (characters > 64000) return null;
    if (node.type === 'text' && node.text === undefined) return null;
    if ((node.type === 'inlineMath' || node.type === 'blockMath') && node.attrs?.latex === undefined) return null;
    if (!content) return node;
    const children: OnlineCastRichNode[] = [];
    for (const child of content) { const next = visit(child, depth + 1); if (!next) return null; children.push(next); }
    return { ...node, content: children };
  }
  return visit(input, 0);
}

export const onlineCastRichDocument = z.unknown().transform((value, context) => {
  if (value === null) return null;
  const parsed = parseOnlineCastRich(value);
  if (!parsed) { context.addIssue({ code: 'custom', message: 'Invalid cast document' }); return z.NEVER; }
  return parsed;
});
