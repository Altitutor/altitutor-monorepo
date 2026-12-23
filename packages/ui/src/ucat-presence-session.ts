export type UcatPresenceCommand =
  | { action: 'version' }
  | { action: 'reserve' | 'enter' | 'refresh' | 'leave'; revision: number }

type PresenceResponse = { revision?: number }
type SendPresence = (command: UcatPresenceCommand) => Promise<PresenceResponse>

export class UcatPresenceSession {
  private revision: number | null = null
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

  private async run(): Promise<boolean> {
    if (this.revision !== null) {
      await this.send({ action: 'refresh', revision: this.revision })
      return !this.stopped
    }
    let version: PresenceResponse
    try {
      version = await this.send({ action: 'version' })
    } catch (error) {
      if (this.stopped) return false
      throw error
    }
    if (this.stopped) return false
    if (typeof version.revision !== 'number' || !Number.isInteger(version.revision) || version.revision < 0) throw new Error('Could not verify presence version')
    let revision: number | null = null
    try {
      const reservation = await this.send({ action: 'reserve', revision: version.revision })
      if (typeof reservation.revision !== 'number' || !Number.isInteger(reservation.revision) || reservation.revision <= 0) throw new Error('Could not verify presence reservation')
      revision = reservation.revision
      this.revision = revision
      if (this.stopped) { this.leave(revision); return false }
      const entered = await this.send({ action: 'enter', revision })
      if (entered.revision !== revision) throw new Error('Could not verify presence entry')
      return !this.stopped
    } catch (error) {
      if (this.stopped) return false
      this.stopped = true
      if (revision !== null) this.leave(revision)
      throw error
    }
  }
}
