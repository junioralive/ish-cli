import assert from "node:assert/strict";
import test from "node:test";
import { friendlyMessage } from "../src/cli/errors.js";
import { IshError } from "../src/provider/errors.js";

test("friendlyMessage preserves IshError hints", () => {
  const out = friendlyMessage(new IshError("Invalid API key.", "Run ish to enter your key."));
  assert.equal(out.title, "Invalid API key.");
  assert.equal(out.hint, "Run ish to enter your key.");
});

test("friendlyMessage maps network errors", () => {
  const out = friendlyMessage(Object.assign(new Error("fetch failed"), { code: "ECONNREFUSED" }));
  assert.match(out.title, /reach the ish API/i);
  assert.ok(out.hint);
});

test("friendlyMessage maps timeouts", () => {
  const out = friendlyMessage(new Error("The operation was aborted due to timeout"));
  assert.match(out.title, /timed out/i);
});
