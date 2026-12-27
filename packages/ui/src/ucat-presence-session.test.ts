import { UcatPresenceSession, type UcatPresenceCommand } from './ucat-presence-session'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

it('DEV-598 exits without waiting for a pending refresh and cannot reactivate it', async () => {
  const waiting = deferred<{ revision?: number }>()
  const sent: UcatPresenceCommand[] = []
  const session = new UcatPresenceSession(async (command) => {
    sent.push(command)
    if (command.action === 'version') return { revision: 4 }
    if (command.action === 'refresh') return waiting.promise
    return { revision: 5 }
  })
  expect(await session.heartbeat()).toBe(true)
  const refresh = session.heartbeat()
  session.stop()
  expect(sent).toEqual([{ action: 'version' }, { action: 'reserve', revision: 4 }, { action: 'enter', revision: 5 }, { action: 'refresh', revision: 5 }, { action: 'leave', revision: 5 }])
  waiting.resolve({ revision: 5 })
  expect(await refresh).toBe(false)
  expect(await session.heartbeat()).toBe(false)
})

it('DEV-598 closes a known reservation without waiting for entry', async () => {
  const waiting = deferred<{ revision?: number }>()
  const entryStarted = deferred<void>()
  const sent: UcatPresenceCommand[] = []
  const session = new UcatPresenceSession(async (command) => {
    sent.push(command)
    if (command.action === 'version') return { revision: 8 }
    if (command.action === 'reserve') return { revision: 9 }
    if (command.action === 'enter') {
      entryStarted.resolve()
      return waiting.promise
    }
    return {}
  })
  const entry = session.heartbeat()
  await entryStarted.promise
  session.stop()
  expect(sent).toEqual([{ action: 'version' }, { action: 'reserve', revision: 8 }, { action: 'enter', revision: 9 }, { action: 'leave', revision: 9 }])
  waiting.resolve({ revision: 9 })
  expect(await entry).toBe(false)
})

it('DEV-598 closes a reservation that returns after Exit without activating it', async () => {
  const waiting = deferred<{ revision?: number }>()
  const sent: UcatPresenceCommand[] = []
  const session = new UcatPresenceSession(async (command) => {
    sent.push(command)
    if (command.action === 'version') return { revision: 8 }
    if (command.action === 'reserve') return waiting.promise
    return {}
  })
  const entry = session.heartbeat()
  await Promise.resolve()
  session.stop()
  waiting.resolve({ revision: 9 })
  expect(await entry).toBe(false)
  expect(sent).toEqual([{ action: 'version' }, { action: 'reserve', revision: 8 }, { action: 'leave', revision: 9 }])
})

it('DEV-598 does not start an old reservation after Exit while its version is pending', async () => {
  const waiting = deferred<{ revision?: number }>()
  const sent: UcatPresenceCommand[] = []
  const session = new UcatPresenceSession(async (command) => { sent.push(command); return waiting.promise })
  const entry = session.heartbeat()
  session.stop()
  waiting.resolve({ revision: 11 })
  expect(await entry).toBe(false)
  expect(sent).toEqual([{ action: 'version' }])
})

it('DEV-598 recovers from a transient version read failure before reserving presence', async () => {
  const sent: UcatPresenceCommand[] = []
  const unavailable = new Error('Unavailable')
  const session = new UcatPresenceSession(async (command) => {
    sent.push(command)
    if (command.action === 'version' && sent.length === 1) throw unavailable
    if (command.action === 'version') return { revision: 2 }
    return { revision: 3 }
  })
  await expect(session.heartbeat()).rejects.toBe(unavailable)
  expect(await session.heartbeat()).toBe(true)
  expect(sent).toEqual([{ action: 'version' }, { action: 'version' }, { action: 'reserve', revision: 2 }, { action: 'enter', revision: 3 }])
})

it('DEV-598 does not retry a stale reservation over a newer entry', async () => {
  const sent: UcatPresenceCommand[] = []
  const conflict = Object.assign(new Error('Presence changed'), { status: 409 })
  const session = new UcatPresenceSession(async (command) => {
    sent.push(command)
    if (command.action === 'version') return { revision: 2 }
    throw conflict
  })
  await expect(session.heartbeat()).rejects.toBe(conflict)
  expect(await session.heartbeat()).toBe(false)
  expect(sent).toEqual([{ action: 'version' }, { action: 'reserve', revision: 2 }])
})

it('retries a failed reservation using the same expected revision', async () => {
  const sent: UcatPresenceCommand[] = []
  const unavailable = Object.assign(new Error('Unavailable'), { status: 503 })
  const session = new UcatPresenceSession(async (command) => {
    sent.push(command)
    if (command.action === 'version') return { revision: 2 }
    if (command.action === 'reserve' && sent.length === 2) throw unavailable
    return { revision: 3 }
  })
  await expect(session.heartbeat()).rejects.toBe(unavailable)
  await expect(session.heartbeat()).resolves.toBe(true)
  expect(sent).toEqual([
    { action: 'version' },
    { action: 'reserve', revision: 2 },
    { action: 'reserve', revision: 2 },
    { action: 'enter', revision: 3 },
  ])
})

it('recovers when entry was accepted and the response was lost', async () => {
  const sent: UcatPresenceCommand[] = []
  const unavailable = Object.assign(new Error('Unavailable'), { status: 503 })
  const conflict = Object.assign(new Error('Presence changed'), { status: 409 })
  const session = new UcatPresenceSession(async (command) => {
    sent.push(command)
    if (command.action === 'version') return { revision: 2 }
    if (command.action === 'enter') throw sent.length === 3 ? unavailable : conflict
    return { revision: 3 }
  })
  await expect(session.heartbeat()).rejects.toBe(unavailable)
  await expect(session.heartbeat()).resolves.toBe(true)
  expect(sent).toEqual([
    { action: 'version' },
    { action: 'reserve', revision: 2 },
    { action: 'enter', revision: 3 },
    { action: 'enter', revision: 3 },
    { action: 'refresh', revision: 3 },
  ])
})
