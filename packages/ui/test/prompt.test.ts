import assert from "node:assert/strict";
import test from "node:test";
import { filterSlashCommands, type SlashCommandSpec } from "../src/input/prompt.js";
import { pasteChip } from "../src/input/paste.js";
import type { Capabilities } from "../src/core/capabilities.js";

const caps = { unicode: true } as Capabilities;

const defaultMenu: SlashCommandSpec[] = [
  { name: "/help", desc: "help" },
  { name: "/clear", desc: "clear" },
  { name: "/plugins", desc: "list plugins" },
  { name: "/plugin", desc: "manage plugins" },
  { name: "/mcp", desc: "mcp servers" },
];

const commands: SlashCommandSpec[] = [
  ...defaultMenu,
  { name: "/caveman", desc: "toggle caveman" },
  { name: "/caveman:caveman", desc: "caveman skill" },
  { name: "/caveman:caveman-commit", desc: "commit skill" },
  { name: "/claude-mem:do", desc: "do skill" },
];

test("bare / shows only the default menu", () => {
  const names = filterSlashCommands(commands, "/", defaultMenu).map((c) => c.name);
  assert.deepEqual(names, ["/help", "/clear", "/plugins", "/plugin", "/mcp"]);
});

test("one typed letter reveals matching plugin commands", () => {
  const names = filterSlashCommands(commands, "/c", defaultMenu).map((c) => c.name);
  assert.deepEqual(names, [
    "/clear",
    "/caveman",
    "/caveman:caveman",
    "/caveman:caveman-commit",
    "/claude-mem:do",
  ]);
});

test("typed prefix reveals matching plugin skills", () => {
  const names = filterSlashCommands(commands, "/cav", defaultMenu).map((c) => c.name);
  assert.deepEqual(names, ["/caveman", "/caveman:caveman", "/caveman:caveman-commit"]);
});

test("typed prefix filters unrelated plugin skills", () => {
  const names = filterSlashCommands(commands, "/cl", defaultMenu).map((c) => c.name);
  assert.deepEqual(names, ["/clear", "/claude-mem:do"]);
});

test("pasteChip summarizes a multi-line paste by line count", () => {
  const raw = Array.from({ length: 25 }, (_, i) => `line ${i}`).join("\n");
  const chip = pasteChip(1, raw, caps);
  assert.equal(chip, "[#1 +25 lines]");
});

test("pasteChip truncates a long single-line preview and reports chars", () => {
  const raw = "the user wants this very long single line of text without breaks";
  const chip = pasteChip(2, raw, caps);
  assert.match(chip, /^\[#2 the user w\u2026 \+\d+c\]$/);
});
