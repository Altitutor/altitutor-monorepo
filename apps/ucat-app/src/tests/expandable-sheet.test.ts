import assert from "node:assert/strict";
import { test } from "node:test";
import { getInitialAndroidSheetDetents } from "../features/navigation/expandable-sheet";

test("only Android detail routes start with a full-height detent", () => {
  for (const name of ["study-orb", "trainer-start"]) {
    assert.equal(getInitialAndroidSheetDetents({ name }, "android"), "half_full");
    assert.equal(getInitialAndroidSheetDetents({ name, params: { details: "1" } }, "android"), "full");
    assert.equal(getInitialAndroidSheetDetents({ name, params: { details: "%31" } }, "android"), "full");
    for (const input of ["%2531", "%", "true", "", ["1"], 1, null]) {
      assert.equal(getInitialAndroidSheetDetents({ name, params: { details: input } }, "android"), "half_full");
    }
    assert.equal(getInitialAndroidSheetDetents({ name, params: { details: "1" } }, "ios"), undefined);
    assert.equal(getInitialAndroidSheetDetents({ name, params: { details: "1" } }, "web"), undefined);
  }
  assert.equal(getInitialAndroidSheetDetents({ name: "trainer-menu", params: { details: "1" } }, "android"), undefined);
});
