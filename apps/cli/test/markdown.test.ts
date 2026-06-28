import test from "node:test";
import assert from "node:assert/strict";
import { formatInlineCode } from "../../../packages/ui/src/output/codeblock.js";
import { StreamReveal } from "../../../packages/ui/src/output/stream.js";
import type { Capabilities } from "../../../packages/ui/src/core/capabilities.js";

const plainCaps: Capabilities = {
  tty: false,
  motion: false,
  color: false,
  truecolor: false,
  unicode: true,
  columns: 80,
};

const colorCaps: Capabilities = {
  tty: true,
  motion: true,
  color: true,
  truecolor: true,
  unicode: true,
  columns: 80,
};

test("formatInlineCode renders markdown bold markers in prose", () => {
  assert.equal(formatInlineCode("**Dark minimal theme** and __Hero__", plainCaps), "Dark minimal theme and Hero");
});

test("formatInlineCode preserves markdown markers inside code spans", () => {
  assert.equal(formatInlineCode("Use `**literal**` then **bold**", plainCaps), "Use **literal** then bold");
});

test("formatInlineCode renders file list headings and inline code", () => {
  const input = "**Files:**\n- `.gitignore`\n- `package.json`\n\n**Directories:**\n- `apps/`";
  const out = formatInlineCode(input, plainCaps);
  assert.match(out, /^Files:\n- \.gitignore\n- package\.json/);
  assert.match(out, /Directories:\n- apps\//);
  assert.doesNotMatch(out, /\*\*|`/);
});

test("StreamReveal waits for a full line before rendering markdown", () => {
  const chunks: string[] = [];
  const stream = {
    columns: 80,
    write(value: string) {
      chunks.push(value);
      return true;
    },
  } as NodeJS.WriteStream;

  const reveal = new StreamReveal(colorCaps, stream);
  reveal.push("**Files");
  assert.equal(chunks.join(""), "");
  reveal.push(":**\n- `.gitignore`\n");
  const out = chunks.join("");
  assert.match(out, /Files:/);
  assert.doesNotMatch(out, /\*\*/);
  assert.doesNotMatch(out, /`\.gitignore`/);
  reveal.end();
});
