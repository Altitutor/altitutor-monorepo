export function computeEma(scores: number[]): number | null {
  if (scores.length === 0) return null
  return scores.slice(1).reduce((ema, score) => 0.5 * score + 0.5 * ema, scores[0])
}
