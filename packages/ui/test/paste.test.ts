import assert from "node:assert/strict";
import test from "node:test";
import {
  BRACKET_PASTE_END,
  BRACKET_PASTE_START,
  normalizePasteText,
  PasteAccumulator,
  pasteChip,
  shouldCollapsePaste,
} from "../src/input/paste.js";
import type { Capabilities } from "../src/core/capabilities.js";

const caps = { unicode: true } as Capabilities;

test("shouldCollapsePaste is true for two or more lines", () => {
  assert.equal(shouldCollapsePaste("a\nb"), true);
  assert.equal(shouldCollapsePaste("single line"), false);
});

test("pasteChip shows line count for multiline paste", () => {
  const raw = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");
  assert.equal(pasteChip(1, raw, caps), "[#1 +100 lines]");
});

test("pasteChip truncates a long single-line preview", () => {
  const raw = "the user wants this very long single line of text without breaks";
  const chip = pasteChip(2, raw, caps);
  assert.match(chip, /^\[#2 the user w\u2026 \+\d+c\]$/);
});

test("normalizePasteText strips bracketed paste escapes", () => {
  const raw = `${BRACKET_PASTE_START}hello\nworld${BRACKET_PASTE_END}`;
  assert.equal(normalizePasteText(raw), "hello\nworld");
});

test("PasteAccumulator reassembles fragmented terminal paste", async () => {
  const out: string[] = [];
  const acc = new PasteAccumulator((raw) => out.push(raw), 25);
  acc.absorb("line 0");
  acc.absorb("\n");
  acc.absorb("line 1");
  acc.absorb("\n");
  acc.absorb("line 2");
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(out.length, 1);
  assert.equal(out[0], "line 0\nline 1\nline 2");
});

test("PasteAccumulator flushes bracketed paste immediately", () => {
  const out: string[] = [];
  const acc = new PasteAccumulator((raw) => out.push(raw));
  acc.absorb(`${BRACKET_PASTE_START}a\nb\n${BRACKET_PASTE_END}`);
  assert.equal(out.length, 1);
  assert.equal(out[0], "a\nb\n");
});

test("PasteAccumulator flushNow on single-char typing", () => {
  const out: string[] = [];
  const acc = new PasteAccumulator((raw) => out.push(raw));
  acc.absorb("partial");
  acc.flushNow();
  assert.deepEqual(out, ["partial"]);
  assert.equal(acc.hasPending(), false);
});
