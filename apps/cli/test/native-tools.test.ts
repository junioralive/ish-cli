import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Capabilities } from "agentish-ui";
import { runNativeTool } from "../src/tools/native.js";
import { ToolPolicy } from "../src/tools/policy.js";
import { looksBinary, parseArgs, safePath, stringArg } from "../src/tools/paths.js";

const caps: Capabilities = {
  tty: false,
  motion: false,
  color: false,
  truecolor: false,
  unicode: false,
  columns: 80,
};

async function fixtureRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "ish-tools-"));
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "src", "app.ts"), "const answer = 41;\nconsole.log(answer);\n");
  return root;
}

function args(value: unknown): string {
  return JSON.stringify(value);
}

test("safePath keeps paths inside root", async () => {
  const root = await fixtureRoot();
  assert.equal(safePath("src/app.ts", root), join(root, "src", "app.ts"));
  assert.throws(() => safePath("../escape.txt", root), /inside the current project/);
});

test("parseArgs and stringArg validate tool args", () => {
  assert.deepEqual(parseArgs('{"path":"src/app.ts"}'), { path: "src/app.ts" });
  assert.equal(stringArg({ path: "src/app.ts" }, "path"), "src/app.ts");
  assert.throws(() => parseArgs("[]"), /must be an object/);
  assert.throws(() => stringArg({}, "path"), /Missing string argument/);
});

test("looksBinary detects control-byte content", () => {
  assert.equal(looksBinary("hello"), false);
  assert.equal(looksBinary("hello\0world"), true);
});

test("read_file returns compact observation with content", async () => {
  const root = await fixtureRoot();
  const result = await runNativeTool("read_file", args({ path: "src/app.ts" }), {
    root,
    caps,
    policy: new ToolPolicy("read-only"),
  });

  assert.equal(result.ok, true);
  assert.match(result.content, /op=read/);
  assert.match(result.content, /path=src\/app\.ts/);
  assert.match(result.content, /const answer = 41/);
});

test("list_files lists file and directory entries", async () => {
  const root = await fixtureRoot();
  const result = await runNativeTool("list_files", args({ path: "." }), {
    root,
    caps,
    policy: new ToolPolicy("read-only"),
  });

  assert.equal(result.ok, true);
  assert.match(result.content, /dir\s+src/);
});

test("grep_files searches under the provided root", async () => {
  const root = await fixtureRoot();
  const result = await runNativeTool("grep_files", args({ pattern: "console", path: ".", glob: "*.ts" }), {
    root,
    caps,
    policy: new ToolPolicy("read-only"),
  });

  assert.equal(result.ok, true);
  assert.match(result.content, /app\.ts/);
  assert.match(result.content, /console/);
});

test("edit_file applies one exact replacement", async () => {
  const root = await fixtureRoot();
  const changed: string[] = [];
  const result = await runNativeTool(
    "edit_file",
    args({ path: "src/app.ts", old_string: "const answer = 41;", new_string: "const answer = 42;" }),
    {
      root,
      caps,
      policy: new ToolPolicy("accept-edits"),
      onFileChanged: (path) => changed.push(path),
    },
  );

  assert.equal(result.ok, true);
  assert.match(await readFile(join(root, "src", "app.ts"), "utf8"), /const answer = 42;/);
  assert.equal(changed.length, 1);
});

test("write_file creates nested files", async () => {
  const root = await fixtureRoot();
  const result = await runNativeTool("write_file", args({ path: "notes/todo.txt", content: "ship ish\n" }), {
    root,
    caps,
    policy: new ToolPolicy("accept-edits"),
  });

  assert.equal(result.ok, true);
  assert.equal(await readFile(join(root, "notes", "todo.txt"), "utf8"), "ship ish\n");
});

test("plan mode blocks source writes but allows plan.md", async () => {
  const root = await fixtureRoot();
  const blocked = await runNativeTool("write_file", args({ path: "src/new.ts", content: "export {}\n" }), {
    root,
    caps,
    policy: new ToolPolicy("accept-edits"),
    planMode: true,
  });

  assert.equal(blocked.ok, false);
  assert.match(blocked.content, /Plan mode is active/);

  const allowed = await runNativeTool("write_file", args({ path: "plan.md", content: "# Plan\n" }), {
    root,
    caps,
    policy: new ToolPolicy("accept-edits"),
    planMode: true,
  });

  assert.equal(allowed.ok, true);
  assert.equal(await readFile(join(root, "plan.md"), "utf8"), "# Plan\n");
});

test("plan mode blocks shell commands", async () => {
  const root = await fixtureRoot();
  const result = await runNativeTool("run_command", args({ command: "echo hi", cwd: "" }), {
    root,
    caps,
    policy: new ToolPolicy("accept-edits"),
    planMode: true,
  });

  assert.equal(result.ok, false);
  assert.match(result.content, /shell commands are blocked/);
});

test("run_command is blocked in read-only mode", async () => {
  const root = await fixtureRoot();
  const result = await runNativeTool("run_command", args({ command: "echo hi", cwd: "" }), {
    root,
    caps,
    policy: new ToolPolicy("read-only"),
  });

  assert.equal(result.ok, false);
  assert.match(result.content, /Read-only mode/);
});

test("run_command requires confirmation even in accept-edits mode", async () => {
  const root = await fixtureRoot();
  const result = await runNativeTool("run_command", args({ command: "printf hi", cwd: "" }), {
    root,
    caps,
    policy: new ToolPolicy("accept-edits"),
  });

  assert.equal(result.ok, false);
  assert.match(result.content, /User declined/);
});
