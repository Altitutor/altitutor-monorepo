import { assertEquals } from "jsr:@std/assert";
import { batchPushDeliveries, messageFor } from "./messages.ts";

const tutor = {
  app_scope: "staff_web",
  category: "tutor_updates",
  expo_push_token: "ExpoPushToken[tutor]",
  notification_id: "1171a7d6-059b-4d69-ac71-00f968bb51c7",
  title: "Private staff title",
  body: "Private student information",
} as const;

Deno.test("tutor pushes use a generic banner and route to the matching inbox item", () => {
  assertEquals(messageFor(tutor), {
    to: "ExpoPushToken[tutor]",
    title: "Tutor update",
    body: "Open Altitutor Tutor to view an inbox update.",
    data: { destination: "inbox", notificationId: "1171a7d6-059b-4d69-ac71-00f968bb51c7" },
    sound: "default",
    channelId: "tutor-updates",
  });
});

Deno.test("devices from separate Expo projects are sent in separate batches", () => {
  const student = {
    app_scope: "student_web",
    category: "sessions",
    expo_push_token: "ExpoPushToken[student]",
    notification_id: "student-notification",
  } as const;
  const ucat = {
    app_scope: "ucat_web",
    category: "new_content",
    expo_push_token: "ExpoPushToken[ucat]",
    notification_id: "ucat-notification",
  } as const;
  const secondTutor = { ...tutor, expo_push_token: "ExpoPushToken[other-tutor]" };

  assertEquals(batchPushDeliveries([tutor, student, ucat, secondTutor]), [
    [student],
    [ucat],
    [tutor, secondTutor],
  ]);
  assertEquals(messageFor(student).data, { destination: "classes" });
  assertEquals(messageFor(ucat).data, { destination: "inbox" });
});

Deno.test("a student schedule push includes the updated time and precise calendar target", () => {
  const startAt = "2026-12-02T04:30:00.000Z";
  const sessionId = "1171a7d6-059b-4d69-ac71-00f968bb51c7";
  const push = messageFor({
    app_scope: "student_web",
    category: "session_changes",
    expo_push_token: "ExpoPushToken[student]",
    notification_id: "student-notification",
    notification_type: "STUDENT_SESSION_CHANGED",
    content: {
      title: "Session time changed",
      body: "Chemistry is now scheduled for Wed 2 Dec, 3:00 PM Adelaide time.",
      metadata: { startAt, sessionId },
    },
  });
  assertEquals(push.body, "Chemistry is now scheduled for Wed 2 Dec, 3:00 PM Adelaide time.");
  assertEquals(push.data, { destination: "classes", type: "STUDENT_SESSION_CHANGED", sessionId, startAt });
});

Deno.test("legacy absence pushes keep private inbox copy off the lock screen", () => {
  const push = messageFor({
    app_scope: "student_web", category: "sessions",
    expo_push_token: "ExpoPushToken[student]", notification_id: "absence",
    notification_type: "STUDENT_ABSENCE_LOGGED",
    content: { title: "Absence recorded", body: "Chemistry", metadata: { sessionId: "session" } },
  });
  assertEquals(push.title, "Session update");
  assertEquals(push.body, "A session update is available.");
  assertEquals(push.data, { destination: "classes", type: "STUDENT_ABSENCE_LOGGED", sessionId: "session" });
});
