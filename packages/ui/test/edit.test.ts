import assert from "node:assert/strict";
import test from "node:test";
import {
  deleteToLineEnd,
  deleteToLineStart,
  deleteWordBefore,
  pushPromptHistory,
} from "../src/input/edit.js";

test("deleteWordBefore removes the previous word", () => {
  assert.deepEqual(deleteWordBefore("hello world test", 16), { text: "hello world ", col: 12 });
  assert.deepEqual(deleteWordBefore("hello world", 11), { text: "hello ", col: 6 });
});

test("deleteToLineStart clears before cursor", () => {
  assert.deepEqual(deleteToLineStart("hello world", 6), { text: "world", col: 0 });
});

test("deleteToLineEnd clears after cursor", () => {
  assert.deepEqual(deleteToLineEnd("hello world", 6), { text: "hello ", col: 6 });
});

test("pushPromptHistory skips consecutive duplicates", () => {
  const history: string[] = [];
  pushPromptHistory(history, "first");
  pushPromptHistory(history, "first");
  pushPromptHistory(history, "second");
  assert.deepEqual(history, ["first", "second"]);
});
