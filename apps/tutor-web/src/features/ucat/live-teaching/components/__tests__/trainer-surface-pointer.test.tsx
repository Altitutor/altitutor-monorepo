/** @jest-environment jsdom */
import { randomUUID } from 'node:crypto'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { LiveQuestionInk } from '../LiveQuestionInk'

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

it('DEV-598 preserves a trainer stroke as it crosses from content into the surrounding surface', async () => {
  Object.defineProperty(crypto, 'randomUUID', { value: randomUUID, configurable: true })
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container)
  const publish = jest.fn()
  const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, top: y, left: x, right: x + width, bottom: y + height, toJSON: () => ({}) })
  try {
    await act(async () => root.render(<LiveQuestionInk questionKey="b1000001-0000-4000-8000-000000000041" onCastInk={publish} compactRegions>{(region) => region('Question', region('Prompt', <p>17 + 8</p>))}</LiveQuestionInk>))
    const surface = container.querySelector<HTMLElement>('[data-ink-region="Question"]')
    const prompt = container.querySelector<HTMLElement>('[data-ink-region="Prompt"]')
    if (!surface || !prompt) throw new Error('Trainer surfaces missing')
    surface.getBoundingClientRect = () => rect(0, 0, 400, 200)
    prompt.getBoundingClientRect = () => rect(80, 80, 80, 40)
    prompt.setPointerCapture = () => undefined
    const event = (type: string, x: number) => {
      const value = new MouseEvent(type, { bubbles: true, clientX: x, clientY: 100, button: 0 })
      Object.defineProperties(value, { pointerId: { value: 1 }, pointerType: { value: 'pen' } })
      return value
    }
    const pen = container.querySelector<HTMLButtonElement>('button[aria-label="Pen"]')
    await act(async () => pen?.click())
    await act(async () => { prompt.dispatchEvent(event('pointerdown', 100)); prompt.dispatchEvent(event('pointermove', 300)); prompt.dispatchEvent(event('pointerup', 300)) })
    expect(surface.querySelector('svg[aria-label="Question ink"] polyline')?.getAttribute('points')).toBe('250,500 750,500')
    expect(publish).toHaveBeenLastCalledWith([expect.objectContaining({ region: 'prompt', surface: true, points: [{ x: 0.25, y: 0.5 }, { x: 0.75, y: 0.5 }] })])
  } finally { await act(async () => root.unmount()); container.remove() }
})
