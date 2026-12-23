import type { Json } from '@altitutor/shared'
import { preparePdfMath } from '@/features/ucat/shared/pdf/math-images'

export type CastRichDocuments = {
  stemRich: Json | null
  promptRich: Json | null
  optionsRich: (Json | null)[]
}

function requireRenderedMath(value: Json | null): void {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    value.forEach(requireRenderedMath)
    return
  }
  if (value.type === 'inlineMath' || value.type === 'blockMath') {
    const attrs = value.attrs
    if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs) || typeof attrs.pdfMathSrc !== 'string' || !attrs.pdfMathSrc.startsWith('data:image/png;base64,')) {
      throw new Error('Cast mathematics could not be rendered')
    }
  }
  Object.values(value).forEach((child) => { if (child !== undefined) requireRenderedMath(child) })
}

export async function prepareCastMath(documents: CastRichDocuments): Promise<CastRichDocuments> {
  const source = [documents.stemRich, documents.promptRich, ...documents.optionsRich]
  const prepared = await preparePdfMath(source.map((document, index) => ({
    id: String(index),
    section_name: '',
    stem_text: document ?? { type: 'doc', content: [] },
    questions: [],
  })))
  const result = prepared.map((item, index) => source[index] === null ? null : item.stem_text)
  result.forEach(requireRenderedMath)
  return { stemRich: result[0], promptRich: result[1], optionsRich: result.slice(2) }
}
