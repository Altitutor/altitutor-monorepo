import { DailyInterviewProvider } from "../../../interviews/server/daily";

it("DEV-598 requests a room-expiry extension without disabling expiry ejection", async () => {
  const request = jest.fn(async () => new Response(JSON.stringify({ name: "ucat-a5980000-0000-4000-8000-000000000020" }), { status: 200 }));
  await new DailyInterviewProvider("fixture-key", request).extendRoom("ucat-a5980000-0000-4000-8000-000000000020", 1797336000);
  expect(request).toHaveBeenCalledWith("https://api.daily.co/v1/rooms/ucat-a5980000-0000-4000-8000-000000000020", expect.objectContaining({
    method: "POST", body: JSON.stringify({ properties: { exp: 1797336000, eject_at_room_exp: true } }),
  }));
});
