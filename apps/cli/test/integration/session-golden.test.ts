import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Capabilities } from "agentish-ui";
import { Conversation } from "../../src/agent/conversation.js";
import { createDefaultHarness } from "../../src/harness/bootstrap.js";
import { setHarness } from "../../src/harness/global.js";
import { ToolPolicy } from "../../src/tools/policy.js";
import type { IshClient } from "../../src/provider/client.js";
import { contentToText } from "../../src/provider/messages.js";

const caps: Capabilities = {
  tty: false,
  motion: false,
  color: false,
  truecolor: false,
  unicode: false,
  columns: 80,
};

const mockClient = {
  completeChat: async () => ({ role: "assistant" as const, content: "done" }),
} as unknown as IshClient;

test("golden session: read file, edit, verify, resume from saved messages", async () => {
  const workdir = await mkdtemp(join(tmpdir(), "ish-golden-"));
  const target = join(workdir, "note.txt");
  await writeFile(target, "hello world\n");

  const registry = await createDefaultHarness({ plugins: false, mcp: false, userPlugins: false, skipRegistry: true });
  setHarness(registry);
  const policy = new ToolPolicy("accept-edits");

  const read = await registry.runTool(
    "read_file",
    JSON.stringify({ path: "note.txt" }),
    { policy, caps, root: workdir },
  );
  assert.equal(read.ok, true);
  assert.match(read.content ?? "", /hello world/);

  const edit = await registry.runTool(
    "edit_file",
    JSON.stringify({ path: "note.txt", old_string: "hello world", new_string: "hello ish" }),
    { policy, caps, root: workdir },
  );
  assert.equal(edit.ok, true);
  assert.equal(await readFile(target, "utf8"), "hello ish\n");

  const convo = new Conversation(mockClient, caps);
  await convo.initProjectContext();
  convo.loadMessages([
    { role: "system", content: "system" },
    { role: "user", content: "update note.txt" },
    { role: "assistant", content: "updated note.txt to hello ish" },
  ]);

  const resumed = convo.exportMessages();
  assert.equal(resumed.length, 3);
  assert.match(contentToText(resumed[2]?.content), /hello ish/);

  const verify = await registry.runTool(
    "read_file",
    JSON.stringify({ path: "note.txt" }),
    { policy, caps, root: workdir },
  );
  assert.match(verify.content ?? "", /hello ish/);
});
