import assert from "node:assert/strict";
import test from "node:test";
import { classifyTool, ToolPolicy, toolConfirmTitle } from "../src/tools/policy.js";

test("toolConfirmTitle uses human-readable labels", () => {
  assert.equal(toolConfirmTitle("write_file"), "Write file");
  assert.equal(toolConfirmTitle("edit_file"), "Edit file");
  assert.equal(toolConfirmTitle("run_command"), "Run command");
});

test("classifyTool maps native tools to actions", () => {
  assert.equal(classifyTool("read_file"), "read");
  assert.equal(classifyTool("grep_files"), "grep");
  assert.equal(classifyTool("edit_file"), "edit");
  assert.equal(classifyTool("write_file"), "write");
  assert.equal(classifyTool("run_command"), "run");
});

test("ask mode confirms writes and commands", () => {
  const policy = new ToolPolicy("ask");
  assert.deepEqual(policy.evaluate("read_file"), { allowed: true, needsConfirm: false });
  assert.deepEqual(policy.evaluate("edit_file"), { allowed: true, needsConfirm: true });
  assert.deepEqual(policy.evaluate("run_command"), { allowed: true, needsConfirm: true });
});

test("accept-edits mode auto-allows edits but not commands", () => {
  const policy = new ToolPolicy("accept-edits");
  assert.deepEqual(policy.evaluate("edit_file"), { allowed: true, needsConfirm: false });
  assert.deepEqual(policy.evaluate("run_command"), { allowed: true, needsConfirm: true });
});

test("read-only mode blocks writes and commands", () => {
  const policy = new ToolPolicy("read-only");
  assert.deepEqual(policy.evaluate("read_file"), { allowed: true, needsConfirm: false });

  const write = policy.evaluate("write_file");
  assert.equal(write.allowed, false);
  assert.equal(write.needsConfirm, false);

  const run = policy.evaluate("run_command");
  assert.equal(run.allowed, false);
  assert.equal(run.needsConfirm, false);
});
