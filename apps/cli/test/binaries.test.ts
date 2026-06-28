import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import test from "node:test";
import { bundledRipgrepPath, checkToolReadiness, resolveRipgrepPath } from "../src/tools/binaries.js";

test("bundled ripgrep path exists after install", async () => {
  const path = bundledRipgrepPath();
  assert.match(path, /rg(\.exe)?$/);
  await access(path);
});

test("checkToolReadiness reports bundled ripgrep", async () => {
  const tools = await checkToolReadiness();
  assert.equal(tools.ripgrep.ok, true);
  assert.equal(tools.ripgrep.source, "bundled");
});

test("resolveRipgrepPath returns bundled binary", async () => {
  const path = await resolveRipgrepPath();
  assert.ok(path);
  assert.equal(path, bundledRipgrepPath());
});
