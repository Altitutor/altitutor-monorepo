type Fetcher = typeof fetch;

export class UcatDailyAdmission {
  constructor(private readonly apiKey: string, private readonly fetcher: Fetcher = fetch) {
    if (!apiKey) throw new Error("Online UCAT calls are not configured");
  }

  private async request(path: string, body: unknown): Promise<Record<string, unknown>> {
    const response = await this.fetcher(`https://api.daily.co/v1${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`UCAT media provider request failed (${response.status})`);
    const result: unknown = await response.json();
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("Invalid UCAT media provider response");
    return result as Record<string, unknown>;
  }

  async createRoom(name: string, expires: number, maxParticipants: number): Promise<string> {
    const room = await this.request("/rooms", {
      name,
      privacy: "private",
      properties: {
        exp: expires,
        eject_at_room_exp: true,
        max_participants: maxParticipants,
        enforce_unique_user_ids: true,
        enable_chat: false,
        enable_screenshare: true,
        enable_knocking: false,
        sfu_switchover: 0.5,
        permissions: { canSend: false, canReceive: { base: false }, canAdmin: false },
      },
    });
    if (typeof room.url !== "string") throw new Error("Invalid UCAT media room URL");
    const url = new URL(room.url);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".daily.co")) throw new Error("Invalid UCAT media room URL");
    return room.url;
  }

  async requestCastPresenter(room: string, presenterId: string): Promise<void> {
    const participantId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!participantId.test(presenterId)) throw new Error("Invalid cast participant");
    const result = await this.request(`/rooms/${encodeURIComponent(room)}/update-permissions`, {
      data: { [presenterId]: { canSend: ["audio", "video", "screenVideo"] } },
    });
    if (result.status !== "sent") throw new Error("Cast permission request was not accepted");
  }

  async requestCastAudience(room: string, audienceId: string, presenterId: string): Promise<void> {
    const participantId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!participantId.test(audienceId) || !participantId.test(presenterId) || audienceId === presenterId) throw new Error("Invalid cast participant");
    const result = await this.request(`/rooms/${encodeURIComponent(room)}/update-permissions`, {
      data: {
        [audienceId]: {
          canReceive: {
            base: { audio: true, video: true, screenVideo: false, screenAudio: false, customVideo: { "*": false }, customAudio: { "*": false } },
            byParticipantId: { [presenterId]: { screenVideo: true } },
          },
        },
      },
    });
    if (result.status !== "sent") throw new Error("Cast permission request was not accepted");
  }

  async token(room: string, actorId: string, name: string, expires: number, permissions: { canSend: boolean; canReceive: boolean }): Promise<string> {
    const result = await this.request("/meeting-tokens", {
      properties: {
        room_name: room,
        user_id: actorId,
        user_name: name,
        is_owner: false,
        exp: expires,
        enable_recording_ui: false,
        permissions: { canSend: permissions.canSend ? ["audio", "video"] : false, canReceive: { base: permissions.canReceive ? { audio: true, video: true, screenVideo: false, screenAudio: false, customVideo: { "*": false }, customAudio: { "*": false } } : false }, canAdmin: false },
      },
    });
    if (typeof result.token !== "string" || !result.token) throw new Error("Invalid UCAT media token");
    return result.token;
  }
}
