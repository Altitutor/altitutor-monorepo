/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { OnlineCast, OnlineCastControls, useOnlineCast } from '../OnlineCast'

const sessionId = 'a5980000-0000-4000-8000-000000000072'
const blockId = 'a5980000-0000-4000-8000-000000000073'
const questionId = 'a5980000-0000-4000-8000-000000000074'
const originalFetch = globalThis.fetch

function PresentQuestion() {
  const cast = useOnlineCast()
  return <button type="button" disabled={!cast?.enabled} onClick={() => cast?.select({ kind: 'question', sessionId, blockId, questionId })}>Present question</button>
}

afterEach(() => { Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: originalFetch }) })

it('DEV-598 tells the presenter when an online cast selection cannot be confirmed and clears feedback on a later successful selection', async () => {
  let attempts = 0
  const request = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') {
      attempts += 1
      return attempts === 1 ? { ok: false, status: 503 } as Response : { ok: true, json: async () => ({ generation: 2 }) } as Response
    }
    return { ok: true, json: async () => ({ available: true }) } as Response
  })
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: request })
  render(<OnlineCast sessionId={sessionId} activeBlockId={blockId} revision={1} allowed><OnlineCastControls /><PresentQuestion /></OnlineCast>)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Present question' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: 'Present question' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Cast update could not be confirmed')
  expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Present question' }))
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  expect(await screen.findByRole('button', { name: 'Stop presenting' })).toBeInTheDocument()
})
