import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Capabilities } from "agentish-ui";
import { Conversation } from "../src/agent/conversation.js";
import { createDefaultHarness } from "../src/harness/bootstrap.js";
import { setHarness } from "../src/harness/global.js";
import { peekPlanModeFooter, planPlugin, refreshPlan } from "../src/harness/plugins/plan.js";
import { PluginRegistry } from "../src/harness/registry.js";
import type { IshClient } from "../src/provider/client.js";
import { contentToText } from "../src/provider/messages.js";

const caps = { tty: true, unicode: true, color: false, columns: 80 } as Capabilities;

import { resetIshStateCache, setPlanMode } from "../src/harness/state.js";

const mockClient = {
  model: "test-model",
  setModel: () => {},
  listModels: async () => ["test-model"],
  chat: async () => ({ content: "ok", toolCalls: [] }),
} as unknown as IshClient;

test("plan mode toggle injects and clears planning instructions", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "ish-plan-state-"));
  const previous = process.env.ISH_STATE_PATH;
  process.env.ISH_STATE_PATH = join(stateDir, "state.json");
  resetIshStateCache();

  try {
    const registry = new PluginRegistry();
    registry.register(planPlugin());
    setHarness(registry);

    const convo = new Conversation(mockClient, caps);
    const ctx = {
      client: mockClient,
      convo,
      caps,
      cwd: process.cwd(),
      session: {
        id: "s",
        name: "n",
        setId: () => {},
        setName: () => {},
        markDirty: () => {},
        persist: async () => {},
      },
    };

    await setPlanMode(true);
    await refreshPlan(convo);
    let system = contentToText(convo.exportMessages()[0]?.content);
    assert.match(system, /PLAN MODE ACTIVE/);
    assert.match(system, /plan\.md/);

    await registry.dispatchSlash("/plan", ctx);
    system = contentToText(convo.exportMessages()[0]?.content);
    assert.doesNotMatch(system, /PLAN MODE ACTIVE/);
  } finally {
    if (previous === undefined) delete process.env.ISH_STATE_PATH;
    else process.env.ISH_STATE_PATH = previous;
    resetIshStateCache();
  }
});

test("peekPlanModeFooter returns banner only when active", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "ish-plan-footer-"));
  const previous = process.env.ISH_STATE_PATH;
  process.env.ISH_STATE_PATH = join(stateDir, "state.json");
  resetIshStateCache();

  try {
    await setPlanMode(false);
    assert.equal(peekPlanModeFooter(caps), null);
    await setPlanMode(true);
    const footer = peekPlanModeFooter(caps);
    assert.ok(footer);
    assert.match(footer!, /PLAN MODE/);
  } finally {
    if (previous === undefined) delete process.env.ISH_STATE_PATH;
    else process.env.ISH_STATE_PATH = previous;
    resetIshStateCache();
  }
});

test("createDefaultHarness registers plan plugin", async () => {
  const registry = await createDefaultHarness({ plugins: true, mcp: false, userPlugins: false });
  const names = registry.slashCommands().map((c) => c.name);
  assert.ok(names.includes("/plan"));
});
