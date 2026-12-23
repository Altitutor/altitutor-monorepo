/** @jest-environment jsdom */
import { TextEncoder } from 'node:util'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { OnlineQuestionInk } from '../OnlineQuestionInk'

jest.mock('../LiveQuestionInk', () => ({ LiveQuestionInk: ({ onCastInk, castEnabled, compactRegions }: { onCastInk?: (value: unknown[]) => void; castEnabled: boolean; compactRegions: boolean }) => <><button type="button" data-compact-regions={String(compactRegions)} data-cast-enabled={String(castEnabled)} onClick={() => onCastInk?.([{ region: 'option:a5980000-0000-4000-8000-000000000076', tool: 'highlighter', colour: '#e11d48', points: [{ x: 0.2, y: 0.4 }] }])}>Draw answer</button><button type="button" onClick={() => onCastInk?.([{ region: 'option:kw1', tool: 'pen', colour: '#2563eb', points: [{ x: 0.1, y: 0.3 }] }])}>Draw trainer option</button><button type="button" onClick={() => onCastInk?.([{ region: 'prompt', tool: 'pen', colour: '#2563eb', points: Array.from({ length: 500 }, (_, index) => ({ x: index / 499, y: index / 499 })) }])}>Draw long line</button><button type="button" onClick={() => onCastInk?.(Array.from({ length: 200 }, () => ({ region: 'prompt', tool: 'pen', colour: '#2563eb', points: Array.from({ length: 100 }, (_, index) => ({ x: index / 99, y: index / 99 })) })))}>Draw full page</button></> }))
if (!globalThis.TextEncoder) Object.defineProperty(globalThis, 'TextEncoder', { configurable: true, value: TextEncoder })
const selection = { sessionId: 'a5980000-0000-4000-8000-000000000072', blockId: 'a5980000-0000-4000-8000-000000000073', questionId: 'a5980000-0000-4000-8000-000000000074', generation: 3 }
const children = () => null
const originalFetch = globalThis.fetch
beforeEach(() => { Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: jest.fn().mockResolvedValue({ status: 200 }) }) })
afterEach(() => { Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: originalFetch }) })

it('DEV-598 sends the option identity and ink style without a client actor or ordering', async () => {
  render(<OnlineQuestionInk selection={selection}>{children}</OnlineQuestionInk>)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Draw answer' })) })
  expect(fetch).toHaveBeenCalledTimes(1)
  const [url, options] = jest.mocked(fetch).mock.calls[0]
  expect(url).toBe(`/api/ucat/live-sessions/${selection.sessionId}/online-cast/ink`)
  expect(JSON.parse(String(options?.body))).toEqual({ blockId: selection.blockId, questionId: selection.questionId, generation: 3, strokes: [{ region: 'option:a5980000-0000-4000-8000-000000000076', tool: 'highlighter', colour: '#e11d48', points: [{ x: 0.2, y: 0.4 }] }] })
})

it('DEV-598 sends a trainer keyword identity without caller-supplied order', async () => {
  render(<OnlineQuestionInk selection={selection} compactRegions>{children}</OnlineQuestionInk>)
  expect(screen.getByRole('button', { name: 'Draw answer' }).getAttribute('data-compact-regions')).toBe('true')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Draw trainer option' })) })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(JSON.parse(String(jest.mocked(fetch).mock.calls[0][1]?.body)).strokes).toEqual([{ region: 'option:kw1', tool: 'pen', colour: '#2563eb', points: [{ x: 0.1, y: 0.3 }] }])
})

it('DEV-598 keeps a long stroke within the payload budget and retains its endpoints', async () => {
  render(<OnlineQuestionInk selection={selection}>{children}</OnlineQuestionInk>)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Draw long line' })) })
  const body = String(jest.mocked(fetch).mock.calls[0][1]?.body)
  const parsed = JSON.parse(body)
  expect(parsed.strokes[0].points).toHaveLength(32)
  expect(parsed.strokes[0].points[0]).toEqual({ x: 0, y: 0 })
  expect(parsed.strokes[0].points[31]).toEqual({ x: 1, y: 1 })
  expect(body.length).toBeLessThan(262144)
})

it('DEV-598 keeps a full page of bounded strokes below the request limit', async () => {
  render(<OnlineQuestionInk selection={selection}>{children}</OnlineQuestionInk>)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Draw full page' })) })
  const body = String(jest.mocked(fetch).mock.calls[0][1]?.body)
  const parsed = JSON.parse(body)
  expect(parsed.strokes).toHaveLength(200)
  expect(parsed.strokes[0].points).toHaveLength(32)
  expect(body.length).toBeLessThan(262144)
})

it('DEV-598 aborts a pending old-item write when the selected generation changes', async () => {
  jest.mocked(fetch).mockReturnValue(new Promise(() => {}))
  const view = render(<OnlineQuestionInk selection={selection}>{children}</OnlineQuestionInk>)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Draw answer' })) })
  const signal = jest.mocked(fetch).mock.calls[0][1]?.signal
  expect(signal?.aborted).toBe(false)
  view.rerender(<OnlineQuestionInk selection={{ ...selection, generation: 4, questionId: 'a5980000-0000-4000-8000-000000000075' }}>{children}</OnlineQuestionInk>)
  expect(signal?.aborted).toBe(true)
})

it('DEV-598 stops publishing after access is lost or the database stand-in denies the writer', async () => {
  jest.mocked(fetch).mockResolvedValue({ status: 403 } as Response)
  const view = render(<OnlineQuestionInk selection={selection}>{children}</OnlineQuestionInk>)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Draw answer' })) })
  expect(screen.getByRole('button', { name: 'Draw answer' }).getAttribute('data-cast-enabled')).toBe('false')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Draw answer' })) })
  expect(fetch).toHaveBeenCalledTimes(1)
  view.rerender(<OnlineQuestionInk selection={null}>{children}</OnlineQuestionInk>)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Draw answer' })) })
  expect(fetch).toHaveBeenCalledTimes(1)
})
