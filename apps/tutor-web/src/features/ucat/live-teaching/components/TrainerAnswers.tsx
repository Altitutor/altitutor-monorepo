'use client'

import { extractSkillTrainerPlainText, findFindWordKeywordOccurrences, type UcatSkillTrainerKey } from '@altitutor/shared'

type Range = { start: number; end: number }

function markedPassage(text: string, ranges: Range[]) {
  const sorted = ranges.filter((range) => Number.isInteger(range.start) && Number.isInteger(range.end) && range.start >= 0 && range.end > range.start && range.end <= text.length).sort((a, b) => a.start - b.start || a.end - b.end)
  const nodes: React.ReactNode[] = []
  let cursor = 0
  for (const range of sorted) {
    if (range.start < cursor) continue
    nodes.push(text.slice(cursor, range.start), <mark key={`${range.start}-${range.end}`}>{text.slice(range.start, range.end)}</mark>)
    cursor = range.end
  }
  nodes.push(text.slice(cursor))
  return nodes
}

export function TrainerAnswers({ trainerKey, content }: { trainerKey: UcatSkillTrainerKey; content: Record<string, unknown> }) {
  let answer: React.ReactNode = null
  if (trainerKey === 'quick_syllogism' && typeof content.answer === 'boolean') answer = content.answer ? 'Yes' : 'No'
  if ((trainerKey === 'mental_maths' || trainerKey === 'calculator_maths') && typeof content.answer === 'number' && Number.isFinite(content.answer)) answer = String(content.answer)
  if (trainerKey === 'numpad_speed' && Array.isArray(content.button_sequence) && content.button_sequence.every((key) => typeof key === 'string')) answer = content.button_sequence.join(' ')
  if ((trainerKey === 'find_word' || trainerKey === 'find_concept') && content.passage && typeof content.passage === 'object' && !Array.isArray(content.passage)) {
    const text = extractSkillTrainerPlainText(content.passage as Record<string, unknown>, { blockSeparator: '\n' })
    let ranges: Range[] = []
    if (trainerKey === 'find_word' && Array.isArray(content.keywords)) {
      ranges = content.keywords.flatMap((keyword: unknown) => {
        if (!keyword || typeof keyword !== 'object' || !('id' in keyword) || !('text' in keyword) || typeof keyword.id !== 'string' || typeof keyword.text !== 'string') return []
        return findFindWordKeywordOccurrences(text, { id: keyword.id, text: keyword.text })
      })
    }
    if (trainerKey === 'find_concept' && Array.isArray(content.occurrences)) {
      ranges = content.occurrences.flatMap((occurrence: unknown) => occurrence && typeof occurrence === 'object' && 'start' in occurrence && 'end' in occurrence && typeof occurrence.start === 'number' && typeof occurrence.end === 'number' ? [{ start: occurrence.start, end: occurrence.end }] : [])
    }
    if (ranges.length) answer = <p className="whitespace-pre-wrap">{markedPassage(text, ranges)}</p>
  }
  return <details className="shrink-0 rounded-lg border px-3 py-2"><summary className="cursor-pointer font-medium">Answers</summary><div className="pt-2 text-sm">{answer ?? 'Answer unavailable.'}</div></details>
}
