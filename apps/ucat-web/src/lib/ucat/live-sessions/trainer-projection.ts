import { extractSkillTrainerPlainText, findFindWordClickableTokens, type UcatSkillTrainerKey } from '@altitutor/shared'
import { z } from 'zod'
import type { SkillTrainerAttemptState } from '@/features/skill-trainer/types/attempt'

const passage = z.record(z.string(), z.unknown())
const keywords = z.array(z.object({ id: z.string(), text: z.string() }))
const occurrence = z.object({ start: z.number().int().nonnegative(), end: z.number().int().nonnegative() })
const stringList = z.array(z.string())

function plainDocument(value: Record<string, unknown>, separator: string) {
  return { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: extractSkillTrainerPlainText(value, { blockSeparator: separator }) }] }] }
}

function safeRichDocument(raw: unknown, depth = 0): Record<string, unknown> | null {
  if (depth > 16) return null
  const node = z.object({ type: z.string(), text: z.string().optional(), content: z.array(z.unknown()).optional(), attrs: z.record(z.string(), z.unknown()).optional(), marks: z.array(z.unknown()).optional() }).safeParse(raw)
  if (!node.success) return null
  const types = ['doc', 'paragraph', 'text', 'heading', 'bulletList', 'orderedList', 'listItem', 'blockquote', 'hardBreak', 'table', 'tableRow', 'tableHeader', 'tableCell', 'horizontalRule', 'image', 'inlineMath', 'blockMath']
  if (!types.includes(node.data.type)) return null
  const result: Record<string, unknown> = { type: node.data.type }
  if (node.data.text !== undefined) result.text = node.data.text
  if (node.data.content) {
    const children = node.data.content.map((child) => safeRichDocument(child, depth + 1))
    if (children.some((child) => child === null)) return null
    result.content = children
  }
  if (node.data.attrs) {
    const attrs = z.object({ level: z.number().optional(), colspan: z.number().optional(), rowspan: z.number().optional(), colwidth: z.array(z.number()).nullable().optional(), src: z.string().nullable().optional(), alt: z.string().nullable().optional(), title: z.string().nullable().optional(), fileId: z.string().nullable().optional(), storagePath: z.string().nullable().optional(), latex: z.string().optional() }).safeParse(node.data.attrs)
    if (!attrs.success) return null
    result.attrs = attrs.data
  }
  if (node.data.marks) {
    const marks = z.array(z.object({ type: z.enum(['bold', 'italic', 'underline', 'strike', 'code', 'superscript', 'subscript']) })).safeParse(node.data.marks)
    if (!marks.success) return null
    result.marks = marks.data
  }
  return result
}

export function projectLiveTrainerState(state: SkillTrainerAttemptState, key: UcatSkillTrainerKey) {
  const source = state.currentItem
  let content: Record<string, unknown> | null = null
  let progress: unknown = null
  if (source && !state.isCompleted) {
    const raw = source.content
    if (key === 'find_word') {
      const parsed = z.object({ passage, keywords, source: z.object({ provider: z.string(), title: z.string(), url: z.string(), license: z.string() }).optional() }).safeParse(raw)
      if (!parsed.success) return null
      content = { passage: plainDocument(parsed.data.passage, '\n'), keywords: parsed.data.keywords, ...(parsed.data.source ? { source: parsed.data.source } : {}) }
      if (state.attempt.progress?.type === 'find_word') progress = { type: 'find_word', placed_keyword_ids: state.attempt.progress.placed_keyword_ids }
    } else if (key === 'find_concept') {
      const parsed = z.object({ passage, concept: z.string(), occurrences: z.array(occurrence) }).safeParse(raw)
      if (!parsed.success) return null
      const text = extractSkillTrainerPlainText(parsed.data.passage)
      const ranges = [...parsed.data.occurrences].sort((a, b) => a.start - b.start)
      if (!ranges.length || ranges.some((range, index) => range.start >= range.end || range.end > text.length || (index > 0 && range.start < ranges[index - 1].end))) return null
      const tokens = findFindWordClickableTokens(text)
      const overlaps = (token: { start: number; end: number }, range: { start: number; end: number }) => token.start < range.end && token.end > range.start
      if (ranges.some((range) => !tokens.some((token) => overlaps(token, range))) || tokens.some((token) => ranges.filter((range) => overlaps(token, range)).length > 1)) return null
      const found = state.attempt.progress?.type === 'find_concept' ? state.attempt.progress.found_occurrence_indexes : []
      const revealed = found.map((index) => parsed.data.occurrences[index]).filter((item) => item !== undefined)
      content = { passage: plainDocument(parsed.data.passage, ''), concept: parsed.data.concept, occurrences: revealed }
      progress = { type: 'find_concept', found_occurrence_indexes: revealed.map((_, index) => index) }
    } else if (key === 'quick_syllogism') {
      const parsed = z.object({ statement: z.string(), premises: stringList.optional(), conclusion: z.string().optional() }).safeParse(raw)
      if (!parsed.success) return null
      content = parsed.data
    } else if (key === 'mental_maths') {
      const parsed = z.object({ expression: z.string() }).safeParse(raw)
      if (!parsed.success) return null
      content = parsed.data
    } else if (key === 'numpad_speed') {
      const parsed = z.object({ button_sequence: stringList, label: z.string().optional() }).safeParse(raw)
      if (!parsed.success) return null
      content = parsed.data
    } else if (key === 'calculator_maths') {
      const parsed = z.object({ expression: z.string().optional(), question: z.unknown().optional() }).safeParse(raw)
      if (!parsed.success) return null
      const question = parsed.data.question === undefined ? undefined : safeRichDocument(parsed.data.question)
      if (question === null || (!parsed.data.expression && !question)) return null
      content = { ...(parsed.data.expression === undefined ? {} : { expression: parsed.data.expression }), ...(question === undefined ? {} : { question }) }
    }
    if (!content) return null
  }
  const attempt = state.attempt
  return {
    attempt: { id: attempt.id, score: attempt.score, streak_count: attempt.streak_count, current_item_index: attempt.current_item_index, progress, config_snapshot: { trainer_key: key, streak_enabled: attempt.config_snapshot.streak_enabled }, ends_at: attempt.ends_at, version: attempt.version },
    currentItem: source && content ? { id: source.id, content } : null,
    nextItem: null,
    remainingSeconds: state.remainingSeconds,
    isExpired: state.isExpired,
    isCompleted: state.isCompleted,
  }
}
