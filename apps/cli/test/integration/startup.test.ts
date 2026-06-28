import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import test from "node:test";

const CLI = join(process.cwd(), "apps/cli/dist/main.js");

test("ish version exits under 300ms without initializing MCP", async () => {
  const started = Date.now();
  const code = await runCli(["version"]);
  const elapsed = Date.now() - started;
  assert.equal(code, 0);
  assert.ok(elapsed < 300, `version took ${elapsed}ms (expected <300ms)`);
});

function runCli(args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { stdio: "ignore" });
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? 1));
  });
}
