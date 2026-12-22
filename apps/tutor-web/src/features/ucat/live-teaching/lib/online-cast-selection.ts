export type OnlineCastSelection =
  | { kind: 'question'; sessionId: string; blockId: string; questionId: string; moduleBlockId?: string }
  | { kind: 'lesson'; sessionId: string; blockId: string; itemId: string }
  | { kind: 'file'; sessionId: string; blockId: string; itemId: string }
  | { kind: 'video'; sessionId: string; blockId: string; itemId: string }
  | { kind: 'trainer'; sessionId: string; blockId: string; itemId: string; moduleBlockId: string | null }

export type OnlineCastInkSelection = { sessionId: string; blockId: string; questionId: string; generation: number }
export type OnlineCastSelectionState =
  | { status: 'idle' | 'pending' | 'unavailable'; ink: null }
  | { status: 'ready'; ink: OnlineCastInkSelection }

export function createOnlineCastSelectionController(
  onChange: (state: OnlineCastSelectionState) => void,
  request: typeof fetch = fetch,
) {
  let version = 0
  let pending = false
  let stopped = false
  let currentInk: OnlineCastInkSelection | null = null
  let desired: { selection: OnlineCastSelection; version: number } | null = null

  const clear = (ink: OnlineCastInkSelection | null) => {
    if (!ink) return
    const captured = version
    void request(`/api/ucat/live-sessions/${ink.sessionId}/online-cast`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ generation: ink.generation }), keepalive: true,
    }).then((response) => {
      if (!response.ok && !stopped && captured === version && !desired && !pending) publish({ status: 'unavailable', ink: null })
    }).catch(() => {
      if (!stopped && captured === version && !desired && !pending) publish({ status: 'unavailable', ink: null })
    })
  }
  const publish = (state: OnlineCastSelectionState) => { if (!stopped) onChange(state) }
  const flush = async () => {
    if (pending || stopped || !desired) return
    const current = desired
    desired = null
    pending = true
    const { selection } = current
    const { sessionId, blockId } = selection
    const body = selection.kind === 'question'
      ? { blockId, questionId: selection.questionId, ...(selection.moduleBlockId ? { moduleBlockId: selection.moduleBlockId } : {}) }
      : selection.kind === 'lesson' || selection.kind === 'file' || selection.kind === 'video'
        ? { kind: selection.kind, blockId, itemId: selection.itemId }
        : { kind: selection.kind, blockId, itemId: selection.itemId, moduleBlockId: selection.moduleBlockId }
    try {
      const response = await request(`/api/ucat/live-sessions/${sessionId}/online-cast${selection.kind === 'question' ? '' : '/content'}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      if (!response.ok) throw new Error('Selection unavailable')
      const result: unknown = await response.json()
      if (!result || typeof result !== 'object' || !('generation' in result) || typeof result.generation !== 'number' || !Number.isSafeInteger(result.generation) || result.generation < 1) throw new Error('Invalid generation')
      const ink = { sessionId, blockId, questionId: selection.kind === 'question' ? selection.questionId : selection.itemId, generation: result.generation }
      if (current.version === version && !stopped) {
        currentInk = ink
        publish({ status: 'ready', ink })
      } else {
        clear(ink)
      }
    } catch {
      // An uncertain write may still reach the server; do not issue a later selection automatically.
      desired = null
      version += 1
      publish({ status: 'unavailable', ink: null })
    } finally {
      pending = false
      if (desired && !stopped) void flush()
    }
  }

  return {
    select(selection: OnlineCastSelection | null) {
      if (stopped) return
      version += 1
      clear(currentInk)
      currentInk = null
      desired = selection ? { selection: { ...selection }, version } : null
      publish({ status: selection ? 'pending' : 'idle', ink: null })
      if (selection) void flush()
    },
    stop() {
      stopped = true
      desired = null
      version += 1
      clear(currentInk)
      currentInk = null
    },
  }
}
