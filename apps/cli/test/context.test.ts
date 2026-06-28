import assert from "node:assert/strict";
import test from "node:test";
import {
  buildLocalContextSummary,
  compactSummaryMessage,
  COMPACT_SUMMARY_HEADER,
} from "../src/agent/context.js";
import type { ChatMessage } from "../src/provider/types.js";
import { contentToText } from "../src/provider/messages.js";

test("buildLocalContextSummary preserves user, assistant, and tool facts", () => {
  const messages: ChatMessage[] = [
    { role: "system", content: "system prompt" },
    { role: "user", content: "please edit src/app.ts and run tests" },
    { role: "assistant", content: null, tool_calls: [{ id: "1", type: "function", function: { name: "read_file", arguments: "{}" } }] },
    { role: "tool", tool_call_id: "1", content: "op=read digest=abc123 path=src/app.ts\nfile contents" },
    { role: "assistant", content: "Edited the file and tests passed." },
  ];

  const summary = buildLocalContextSummary(messages);
  assert.match(summary, new RegExp(`^${COMPACT_SUMMARY_HEADER}:`));
  assert.match(summary, /please edit src\/app\.ts and run tests/);
  assert.match(summary, /assistant requested tools: read_file/);
  assert.match(summary, /op=read path=src\/app\.ts/);
  assert.match(summary, /Edited the file and tests passed/);
});

test("compactSummaryMessage creates a reusable context message", () => {
  const message = compactSummaryMessage(`${COMPACT_SUMMARY_HEADER}:\n- User asked for session support.`);
  assert.equal(message.role, "user");
  assert.match(contentToText(message.content), /Previous conversation summary/);
  assert.match(contentToText(message.content), /User asked for session support/);
  assert.match(contentToText(message.content), /Do not repeat it to the user/);
});
