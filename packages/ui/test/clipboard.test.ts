import assert from "node:assert/strict";
import test from "node:test";
import {
  imageChip,
  isMacPlatform,
  isNewlineShortcut,
  isPasteImageShortcut,
  isPasteTextShortcut,
  newlineKeyLabel,
  pasteImageKeyLabel,
  pasteTextKeyLabel,
} from "../src/input/clipboard.js";

test("imageChip formats numbered placeholders", () => {
  assert.equal(imageChip(1), "[Image 1]");
  assert.equal(imageChip(2), "[Image 2]");
});

test("isPasteTextShortcut uses cmd+v on macOS and ctrl+v on Windows", () => {
  const orig = process.platform;
  try {
    Object.defineProperty(process, "platform", { value: "darwin" });
    assert.equal(isPasteTextShortcut("v", { meta: true, ctrl: false }), true);
    assert.equal(isPasteTextShortcut("v", { ctrl: true, meta: false }), false);

    Object.defineProperty(process, "platform", { value: "win32" });
    assert.equal(isPasteTextShortcut("v", { ctrl: true, meta: false }), true);
    assert.equal(isPasteTextShortcut("v", { meta: true, ctrl: false }), false);
  } finally {
    Object.defineProperty(process, "platform", { value: orig });
  }
});

test("isPasteImageShortcut uses ctrl+v on macOS and alt+v on Windows", () => {
  const orig = process.platform;
  try {
    Object.defineProperty(process, "platform", { value: "darwin" });
    assert.equal(isPasteImageShortcut("v", { ctrl: true, meta: false }), true);
    assert.equal(isPasteImageShortcut("v", { meta: true, ctrl: false }), false);

    Object.defineProperty(process, "platform", { value: "win32" });
    assert.equal(isPasteImageShortcut("v", { meta: true, ctrl: false }), true);
    assert.equal(isPasteImageShortcut("v", { ctrl: true, meta: false }), false);
  } finally {
    Object.defineProperty(process, "platform", { value: orig });
  }
});

test("pasteTextKeyLabel is platform-specific", () => {
  const orig = process.platform;
  try {
    Object.defineProperty(process, "platform", { value: "darwin" });
    assert.equal(pasteTextKeyLabel(), "cmd+v paste");
    Object.defineProperty(process, "platform", { value: "win32" });
    assert.equal(pasteTextKeyLabel(), "ctrl+v paste");
  } finally {
    Object.defineProperty(process, "platform", { value: orig });
  }
});

test("isNewlineShortcut uses option/alt+enter on both platforms", () => {
  assert.equal(isNewlineShortcut("return", { meta: true, ctrl: false }), true);
  assert.equal(isNewlineShortcut("enter", { meta: true, ctrl: false }), true);
  assert.equal(isNewlineShortcut("return", { ctrl: true, meta: false }), false);
});

test("pasteImageKeyLabel is platform-specific", () => {
  const orig = process.platform;
  try {
    Object.defineProperty(process, "platform", { value: "darwin" });
    assert.equal(pasteImageKeyLabel(), "ctrl+v image");
    Object.defineProperty(process, "platform", { value: "win32" });
    assert.equal(pasteImageKeyLabel(), "alt+v image");
  } finally {
    Object.defineProperty(process, "platform", { value: orig });
  }
});

test("newlineKeyLabel is platform-specific", () => {
  const orig = process.platform;
  try {
    Object.defineProperty(process, "platform", { value: "darwin" });
    assert.equal(newlineKeyLabel(), "option+enter newline");
    Object.defineProperty(process, "platform", { value: "win32" });
    assert.equal(newlineKeyLabel(), "alt+enter newline");
  } finally {
    Object.defineProperty(process, "platform", { value: orig });
  }
});

test("isMacPlatform detects darwin", () => {
  const orig = process.platform;
  try {
    Object.defineProperty(process, "platform", { value: "darwin" });
    assert.equal(isMacPlatform(), true);
    Object.defineProperty(process, "platform", { value: "win32" });
    assert.equal(isMacPlatform(), false);
  } finally {
    Object.defineProperty(process, "platform", { value: orig });
  }
});
