import test from "node:test";
import assert from "node:assert/strict";
import { generateMeetingCode, normalizeMeetingCode } from "./meetingCode.js";

test("normalizes meeting codes entered with uppercase letters and spacing", () => {
  assert.equal(normalizeMeetingCode("  ABC DEFG HIJ  "), "abc-defg-hij");
  assert.equal(normalizeMeetingCode("Room-123"), "room-123");
});

test("rejects missing, too-short and overlong meeting codes", () => {
  for (const input of [undefined, null, "", "  ", "ab", "a".repeat(33)]) {
    assert.equal(normalizeMeetingCode(input), null, String(input));
  }
  assert.equal(normalizeMeetingCode("abc"), "abc");
  assert.equal(normalizeMeetingCode("a".repeat(32)), "a".repeat(32));
});

test("rejects malformed room links and disallowed characters", () => {
  for (const input of [
    "https://example.com/abc-defg-hij",
    "abc/def",
    "abc?admin=true",
    "abc#fragment",
    "abc%2Fdef",
    "abc_def",
    "<script>",
  ]) {
    assert.equal(normalizeMeetingCode(input), null, input);
  }
});

test("generated meeting codes match the expected format and pass validation", () => {
  for (let i = 0; i < 20; i += 1) {
    const code = generateMeetingCode();
    assert.match(code, /^[abcdefghijkmnpqrstuvwxyz]{3}-[abcdefghijkmnpqrstuvwxyz]{4}-[abcdefghijkmnpqrstuvwxyz]{3}$/);
    assert.equal(normalizeMeetingCode(code), code);
  }
});
