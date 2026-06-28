import assert from "node:assert/strict";
import test from "node:test";
import { buildUserMessage, contentToText, stripImageChips } from "../src/provider/messages.js";

test("buildUserMessage sends base64 images in multimodal content", () => {
  const msg = buildUserMessage("what is this?", [{ mime: "image/png", base64: "abc123" }]);
  assert.equal(msg.role, "user");
  assert.ok(Array.isArray(msg.content));
  const parts = msg.content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
  assert.equal(parts[0]?.type, "text");
  assert.equal(parts[0]?.text, "what is this?");
  assert.equal(parts[1]?.type, "image_url");
  assert.equal(parts[1]?.image_url?.url, "data:image/png;base64,abc123");
});

test("stripImageChips removes image placeholders from text", () => {
  assert.equal(stripImageChips("look at [Image 1] please"), "look at please");
});

test("contentToText flattens multimodal parts", () => {
  const text = contentToText([
    { type: "text", text: "hello" },
    { type: "image_url", image_url: { url: "data:image/png;base64,x" } },
  ]);
  assert.equal(text, "hello [image]");
});
