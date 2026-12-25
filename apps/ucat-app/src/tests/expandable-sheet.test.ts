import assert from "node:assert/strict";
import { test } from "node:test";
import { getInitialAndroidSheetDetents } from "../features/navigation/expandable-sheet";

test("only Android detail routes start with a full-height detent", () => {
  for (const route of ["study-orb", "trainer-start"]) {
    assert.equal(getInitialAndroidSheetDetents(route, undefined, "android"), "half_full");
    assert.equal(getInitialAndroidSheetDetents(route, "1", "android"), "full");
    assert.equal(getInitialAndroidSheetDetents(route, "1", "ios"), undefined);
    assert.equal(getInitialAndroidSheetDetents(route, "1", "web"), undefined);
  }
  assert.equal(getInitialAndroidSheetDetents("trainer-menu", "1", "android"), undefined);
});
