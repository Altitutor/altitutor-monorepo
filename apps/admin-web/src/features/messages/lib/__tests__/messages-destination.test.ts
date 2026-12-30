import {
  messagesDestination,
  messagesDestinationId,
  restoreMessagesDestination,
  selectMessagesDestination,
} from "../messages-destination";

it("creates the exact conversation destination for a referenced message", () => {
  expect(
    messagesDestination({
      kind: "conversation",
      conversationId: "old",
      messageId: "bubble",
    }),
  ).toEqual({
    id: "old",
    query: "conversation=old&message=bubble",
    href: "/messages?conversation=old&message=bubble",
  });
});

it("selects a group without carrying reference keys or losing list settings", () => {
  const query = new URLSearchParams(
    "search=math&contact=old&conversation=legacy&group=other&message=bubble&focus=again&sender=school",
  );
  expect(
    selectMessagesDestination(query, { kind: "group", conversationId: "new" }),
  ).toBe("/messages?search=math&sender=school&group=new");
  expect(query.get("message")).toBe("bubble");
});

it("returns to the collection while retaining filters", () => {
  expect(
    selectMessagesDestination(
      "contact=old&message=bubble&focus=again&search=math",
      null,
    ),
  ).toBe("/messages?search=math");
  expect(selectMessagesDestination("group=old", null)).toBe("/messages");
});

it.each([
  ["contact=person&group=group&conversation=legacy", "person"],
  ["group=group&conversation=legacy", "group"],
  ["conversation=legacy&message=bubble", "legacy"],
  ["contact=&group=group", ""],
  ["group=&conversation=legacy", ""],
])("preserves pane identity precedence for %s", (query, expected) => {
  expect(messagesDestinationId(query)).toBe(expected);
});

it("restores a fallback contact without losing the saved query", () => {
  expect(restoreMessagesDestination("search=math", "person")).toEqual({
    id: "person",
    query: "search=math&contact=person",
  });
  expect(
    restoreMessagesDestination("contact=&group=group", "person"),
  ).toBeNull();
  expect(
    restoreMessagesDestination(
      "group=group&message=bubble&focus=again",
      "person",
    ),
  ).toEqual({
    id: "group",
    query: "group=group&message=bubble&focus=again",
  });
});
