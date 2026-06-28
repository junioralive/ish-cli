import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import test from "node:test";
import { readMessage } from "../src/input/prompt.js";
import type { Capabilities } from "../src/core/capabilities.js";

const caps = { tty: true, unicode: true, color: false, columns: 80 } as Capabilities;

function fakeStdin(): PassThrough & { isTTY?: boolean; setRawMode?: (m: boolean) => void } {
  const s = new PassThrough() as PassThrough & { isTTY?: boolean; setRawMode?: (m: boolean) => void };
  s.isTTY = true;
  s.setRawMode = () => {};
  return s;
}

function withFakeIO<T>(stdin: PassThrough, run: () => Promise<T>): Promise<T> {
  const origIn = Object.getOwnPropertyDescriptor(process, "stdin");
  const origOut = Object.getOwnPropertyDescriptor(process, "stdout");
  const fakeOut = { columns: 80, write: () => true };
  Object.defineProperty(process, "stdin", { value: stdin, configurable: true });
  Object.defineProperty(process, "stdout", { value: fakeOut, configurable: true });
  const restore = () => {
    if (origIn) Object.defineProperty(process, "stdin", origIn);
    if (origOut) Object.defineProperty(process, "stdout", origOut);
  };
  return run().finally(restore);
}

test("bracketed multi-line paste is one submission, not one prompt per line", async () => {
  const stdin = fakeStdin();
  const result = withFakeIO(stdin, () => readMessage({ caps }));

  // Bracketed paste of three lines, followed by a real Enter to submit.
  await new Promise((r) => setTimeout(r, 10));
  stdin.write("\x1b[200~");
  stdin.write("line one\rline two\rline three");
  stdin.write("\x1b[201~");
  await new Promise((r) => setTimeout(r, 10));
  stdin.write("\r");

  const res = await result;
  assert.equal(res.eof, false);
  assert.equal(res.text, "line one\nline two\nline three");
});

test("bracketed paste does not submit on its own", async () => {
  const stdin = fakeStdin();
  let settled = false;
  const result = withFakeIO(stdin, () => readMessage({ caps })).then((r) => {
    settled = true;
    return r;
  });

  await new Promise((r) => setTimeout(r, 10));
  stdin.write("\x1b[200~a\rb\rc\x1b[201~");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(settled, false, "paste alone should not resolve the prompt");

  stdin.write("\r");
  const res = await result;
  assert.equal(res.text, "a\nb\nc");
});
