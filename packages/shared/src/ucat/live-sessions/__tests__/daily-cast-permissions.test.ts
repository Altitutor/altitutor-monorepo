import { UcatDailyAdmission } from "../server/daily-admission";

it("DEV-598 grants cast sending only to the exact presenter connection", async () => {
  const requests: Array<{ url: string; body: unknown }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    requests.push({ url: String(input), body: JSON.parse(String(init?.body)) as unknown });
    return new Response('{"status":"sent"}', { status: 200 });
  };
  const provider = new UcatDailyAdmission("fixture-key", fetcher);
  const presenter = "a5980000-0000-4000-8000-000000000032";
  await provider.requestCastPresenter("ucat-workshop", presenter);
  expect(requests).toEqual([{ url: "https://api.daily.co/v1/rooms/ucat-workshop/update-permissions", body: { data: {
    [presenter]: { canSend: ["audio", "video", "screenVideo"] },
  } } }]);
  await expect(provider.requestCastPresenter("ucat-workshop", "*")).rejects.toThrow("Invalid cast participant");
  expect(requests).toHaveLength(1);
});

it("DEV-598 scopes an audience cast grant to one current presenter connection", async () => {
  const requests: Array<{ url: string; body: unknown }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    requests.push({ url: String(input), body: JSON.parse(String(init?.body)) as unknown });
    return new Response('{"status":"sent"}', { status: 200 });
  };
  const provider = new UcatDailyAdmission("fixture-key", fetcher);
  const audience = "a5980000-0000-4000-8000-000000000031";
  const presenter = "a5980000-0000-4000-8000-000000000032";
  await provider.requestCastAudience("ucat-workshop", audience, presenter);
  expect(requests).toEqual([{ url: "https://api.daily.co/v1/rooms/ucat-workshop/update-permissions", body: { data: {
    [audience]: { canReceive: {
      base: { audio: true, video: true, screenVideo: false, screenAudio: false, customVideo: { "*": false }, customAudio: { "*": false } },
      byParticipantId: { [presenter]: { screenVideo: true } },
    } },
  } } }]);
  await expect(provider.requestCastAudience("ucat-workshop", "*", presenter)).rejects.toThrow("Invalid cast participant");
  await expect(provider.requestCastAudience("ucat-workshop", audience, "*")).rejects.toThrow("Invalid cast participant");
  await expect(provider.requestCastAudience("ucat-workshop", audience, audience)).rejects.toThrow("Invalid cast participant");
  expect(requests).toHaveLength(1);
});
