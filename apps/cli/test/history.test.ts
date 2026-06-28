import assert from "node:assert/strict";
import test from "node:test";
import { rewindMessages } from "../src/agent/history.js";
import type { ChatMessage } from "../src/provider/types.js";

test("rewindMessages removes the latest user turn and following messages", () => {
  const messages: ChatMessage[] = [
    { role: "system", content: "system" },
    { role: "user", content: "first" },
    { role: "assistant", content: "first reply" },
    { role: "user", content: "second" },
    { role: "assistant", content: "second reply" },
    { role: "tool", tool_call_id: "1", content: "tool result" },
  ];

  const result = rewindMessages(messages, 1);

  assert.equal(result.removedTurns, 1);
  assert.deepEqual(result.messages.map((m) => m.content), ["system", "first", "first reply"]);
});

test("rewindMessages preserves compact summaries", () => {
  const messages: ChatMessage[] = [
    { role: "system", content: "system" },
    { role: "user", content: "Previous conversation summary:\nimportant context" },
    { role: "user", content: "latest" },
    { role: "assistant", content: "latest reply" },
  ];

  const result = rewindMessages(messages, 2);

  assert.equal(result.removedTurns, 1);
  assert.deepEqual(result.messages.map((m) => m.content), [
    "system",
    "Previous conversation summary:\nimportant context",
  ]);
});
