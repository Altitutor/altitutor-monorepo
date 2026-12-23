import { UcatRichContentBlock } from './UcatRichContentBlock'
import type { UcatEnginePreviewQuestion } from './UcatQuestionEnginePreview'

export function UcatQuestionAnswerPanel({ question, includeAllOptionExplanations = false }: { question: UcatEnginePreviewQuestion; includeAllOptionExplanations?: boolean }) {
  return <section aria-label="Answers" className="max-h-40 shrink-0 space-y-2 overflow-y-auto border-t p-3">
    <h3 className="font-semibold">Answers</h3>
    {(question.options ?? []).filter((option) => option.answerKeyValue || (includeAllOptionExplanations && (option.answerExplanation || option.answerExplanationJson))).map((option) => <div key={option.id} className="space-y-1"><p className="text-sm">{option.answerKeyValue ? `${option.answerKeyValue === 'correct' ? 'Correct' : option.answerKeyValue}: ` : ''}{option.text}</p>{option.answerExplanation || option.answerExplanationJson ? <UcatRichContentBlock json={option.answerExplanationJson} plainText={option.answerExplanation ?? ''} textTone="theme" /> : null}</div>)}
    {question.answerExplanation || question.answerExplanationJson ? <UcatRichContentBlock json={question.answerExplanationJson} plainText={question.answerExplanation ?? ''} textTone="theme" /> : null}
  </section>
}
