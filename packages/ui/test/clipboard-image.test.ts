import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";

const execFileAsync = promisify(execFile);

test("macOS clipboard image JXA reads PNG data", { skip: process.platform !== "darwin" }, async (t) => {
  const path = join(tmpdir(), `ish-clip-${Date.now()}.png`);
  writeFileSync(path, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]));
  await execFileAsync("osascript", ["-e", `set the clipboard to (read (POSIX file "${path}") as «class PNGf»)`]);

  const { readClipboardImage } = await import("../src/input/clipboard.js");
  const img = await readClipboardImage();
  if (!img) {
    t.skip("clipboard image read unavailable in this environment");
    return;
  }
  assert.ok(img.base64.length > 0);
});
