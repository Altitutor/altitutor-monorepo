import { randomUuid } from './lib/random-uuid'

export type UcatPresenceCommand =
  | { action: 'version' }
  | { action: 'reserve'; revision: number; requestId: string }
  | { action: 'enter' | 'refresh' | 'leave'; revision: number }

type PresenceResponse = { revision?: number }
type SendPresence = (command: UcatPresenceCommand) => Promise<PresenceResponse>

function statusOf(error: unknown) {
  return error && typeof error === 'object' && 'status' in error ? error.status : undefined
}

export class UcatPresenceSession {
  private readonly requestId = randomUuid()
  private expectedRevision: number | null = null
  private revision: number | null = null
  private entered = false
  private entryUncertain = false
  private stopped = false
  private pending: Promise<boolean> | null = null

  constructor(private readonly send: SendPresence) {}

  heartbeat(): Promise<boolean> {
    if (this.stopped) return Promise.resolve(false)
    if (this.pending) return this.pending
    const pending = this.run()
    this.pending = pending
    void pending.finally(() => { if (this.pending === pending) this.pending = null }).catch(() => undefined)
    return pending
  }

  stop(): void {
    if (this.stopped) return
    this.stopped = true
    if (this.revision !== null) this.leave(this.revision)
  }

  private leave(revision: number): void {
    void this.send({ action: 'leave', revision }).catch(() => undefined)
  }

  private async reserve() {
    if (this.expectedRevision === null) {
      const { revision } = await this.send({ action: 'version' })
      if (this.stopped) return null
      if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) {
        throw new Error('Could not verify presence version')
      }
      this.expectedRevision = revision
    }

    // Retry against the same version. A later tab can acquire a new version
    // without this tab's delayed request displacing it.
    const { revision } = await this.send({ action: 'reserve', revision: this.expectedRevision, requestId: this.requestId })
    if (revision !== this.expectedRevision + 1) {
      throw new Error('Could not verify presence reservation')
    }
    this.revision = revision
    if (this.stopped) {
      this.leave(revision)
      return null
    }
    return revision
  }

  private async enter(revision: number) {
    const wasUncertain = this.entryUncertain
    this.entryUncertain = true
    try {
      const response = await this.send({ action: 'enter', revision })
      if (response.revision !== revision) throw new Error('Could not verify presence entry')
    } catch (error) {
      if (this.stopped || !wasUncertain || statusOf(error) !== 409) throw error
      // A committed entry may have lost its response. Refresh can succeed
      // only for this same active reservation.
      await this.send({ action: 'refresh', revision })
    }
    this.entered = true
  }

  private async run(): Promise<boolean> {
    try {
      const revision = this.revision ?? await this.reserve()
      if (revision === null || this.stopped) return false
      if (this.entered) await this.send({ action: 'refresh', revision })
      else await this.enter(revision)
      return !this.stopped
    } catch (error) {
      if (this.stopped) return false
      const status = statusOf(error)
      if (status === 409 || (this.expectedRevision !== null && (status === 401 || status === 403))) this.stop()
      throw error
    }
  }
}
