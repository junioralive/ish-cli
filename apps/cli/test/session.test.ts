import assert from "node:assert/strict";
import test from "node:test";
import { formatTimeAgo, newSessionId, sessionNameFromPrompt } from "../src/session/store.js";

test("newSessionId uses safe opaque session format", () => {
  const id = newSessionId();
  assert.match(id, /^session-[a-f0-9]{6}-[a-f0-9]{6}-[a-f0-9]{6}$/);
});

test("newSessionId generates unique ids", () => {
  const ids = new Set(Array.from({ length: 100 }, () => newSessionId()));
  assert.equal(ids.size, 100);
});

test("sessionNameFromPrompt creates compact readable titles", () => {
  assert.equal(sessionNameFromPrompt("  fix the provider retry bug please  "), "fix the provider retry bug please");
  assert.equal(
    sessionNameFromPrompt("one two three four five six seven eight nine ten"),
    "one two three four five six seven eight",
  );
});

test("formatTimeAgo returns human-friendly relative labels", () => {
  assert.equal(formatTimeAgo(new Date().toISOString()), "just now");
  assert.equal(formatTimeAgo(new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString()), "6hr ago");
  assert.equal(formatTimeAgo(new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()), "1 day ago");
});
