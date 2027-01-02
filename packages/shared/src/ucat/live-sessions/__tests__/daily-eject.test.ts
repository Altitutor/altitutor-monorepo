import { DailyInterviewProvider } from "../../../interviews/server/daily";

it("DEV-598 requests ejection and blocks the removed participant identity from rejoining", async () => {
  const request = jest.fn(async () => new Response(JSON.stringify({}), { status: 200 }));
  await new DailyInterviewProvider("fixture-key", request).ejectUser("ucat-a5980000-0000-4000-8000-000000000020", "a5980000-0000-4000-8000-000000000030");
  expect(request).toHaveBeenCalledWith("https://api.daily.co/v1/rooms/ucat-a5980000-0000-4000-8000-000000000020/eject", expect.objectContaining({
    method: "POST", body: JSON.stringify({ user_ids: ["a5980000-0000-4000-8000-000000000030"], ban: true }),
  }));
});
