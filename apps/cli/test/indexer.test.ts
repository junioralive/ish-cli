import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildProjectIndex, formatProjectFacts } from "../src/project/indexer.js";

test("buildProjectIndex captures scripts, dirs, configs, and ignores", async () => {
  const root = await mkdtemp(join(tmpdir(), "ish-index-"));
  await mkdir(join(root, "src"));
  await mkdir(join(root, "node_modules"));
  await mkdir(join(root, "coverage"));
  await writeFile(
    join(root, "package.json"),
    JSON.stringify({ scripts: { test: "node --test", build: "tsc" } }, null, 2),
  );
  await writeFile(join(root, "tsconfig.json"), "{}");
  await writeFile(join(root, ".gitignore"), "coverage/\n.env\n");

  const facts = await buildProjectIndex(root);

  assert.equal(facts.name, root.split("/").pop());
  assert.equal(facts.packageManager, undefined);
  assert.deepEqual(facts.scripts, ["test", "build"]);
  assert.deepEqual(facts.sourceDirs, ["src"]);
  assert.deepEqual(facts.configFiles.sort(), [".gitignore", "package.json", "tsconfig.json"].sort());
  assert.ok(facts.ignoredDirs.includes("node_modules"));
  assert.ok(facts.ignoredDirs.includes("coverage"));
  assert.equal(facts.testCommand, "npm test");
});

test("formatProjectFacts includes high-value project facts", async () => {
  const text = formatProjectFacts({
    cwd: "/tmp/example",
    name: "example",
    packageManager: "npm",
    scripts: ["test", "build"],
    sourceDirs: ["src"],
    configFiles: ["package.json", "tsconfig.json"],
    ignoredDirs: ["node_modules"],
    testCommand: "npm test",
  });

  assert.match(text, /Project: example/);
  assert.match(text, /Package manager: npm/);
  assert.match(text, /Scripts: test, build/);
  assert.match(text, /Config files: package\.json, tsconfig\.json/);
  assert.match(text, /Ignored dirs: node_modules/);
  assert.match(text, /Suggested verify: npm test/);
});
