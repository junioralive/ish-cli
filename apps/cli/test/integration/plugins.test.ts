import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Capabilities } from "agentish-ui";
import { Conversation } from "../../src/agent/conversation.js";
import { createPluginsFromInstalled } from "../../src/harness/claude-plugin-loader.js";
import { setHarness } from "../../src/harness/global.js";
import { PluginRegistry } from "../../src/harness/registry.js";
import { cavemanPlugin } from "../../src/harness/plugins/caveman.js";
import { resetIshStateCache } from "../../src/harness/state.js";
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
  completeChat: async () => ({ role: "assistant" as const, content: "" }),
} as unknown as IshClient;

test("plugin slash command injects skill into system context", async () => {
  const root = await pluginFixture();
  const plugins = await createPluginsFromInstalled({ skipRegistry: true, pluginDirs: [join(root, "fixture")] });
  const registry = new PluginRegistry();
  for (const plugin of plugins) registry.register(plugin);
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

  const outcome = await registry.dispatchSlash("/fixture:ship-it my args", ctx);
  assert.equal(outcome, "handled");

  const system = contentToText(convo.exportMessages()[0]?.content);
  assert.match(system, /\[Plugin \/fixture:ship-it\]/);
  assert.match(system, /Ship It/);
  assert.match(system, /my args/);
});

test("caveman slash toggles injected instructions", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "ish-caveman-state-"));
  const previous = process.env.ISH_STATE_PATH;
  process.env.ISH_STATE_PATH = join(stateDir, "state.json");
  resetIshStateCache();

  try {
    const registry = new PluginRegistry();
    registry.register(cavemanPlugin());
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

    await registry.dispatchSlash("/caveman full", ctx);
    let system = contentToText(convo.exportMessages()[0]?.content);
    assert.match(system, /CAVEMAN MODE ACTIVE/);

    await registry.dispatchSlash("/caveman off", ctx);
    system = contentToText(convo.exportMessages()[0]?.content);
    assert.doesNotMatch(system, /CAVEMAN MODE ACTIVE/);
  } finally {
    if (previous === undefined) delete process.env.ISH_STATE_PATH;
    else process.env.ISH_STATE_PATH = previous;
    resetIshStateCache();
  }
});

test("caveman plugin skill routes to native toggle", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "ish-caveman-plugin-state-"));
  const previous = process.env.ISH_STATE_PATH;
  process.env.ISH_STATE_PATH = join(stateDir, "state.json");
  resetIshStateCache();

  try {
    const root = await cavemanPluginFixture();
    const plugins = await createPluginsFromInstalled({ skipRegistry: true, pluginDirs: [join(root, "caveman")] });
    const registry = new PluginRegistry();
    for (const plugin of plugins) registry.register(plugin);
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

    await registry.dispatchSlash("/caveman:caveman ultra", ctx);
    let system = contentToText(convo.exportMessages()[0]?.content);
    assert.match(system, /CAVEMAN MODE ACTIVE/);
    assert.match(system, /level: ultra/);
    assert.doesNotMatch(system, /\[Plugin \/caveman:caveman\]/);

    await registry.dispatchSlash("/caveman:caveman off", ctx);
    system = contentToText(convo.exportMessages()[0]?.content);
    assert.doesNotMatch(system, /CAVEMAN MODE ACTIVE/);
  } finally {
    if (previous === undefined) delete process.env.ISH_STATE_PATH;
    else process.env.ISH_STATE_PATH = previous;
    resetIshStateCache();
  }
});

async function pluginFixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "ish-plugin-slash-"));
  const pluginRoot = join(root, "fixture");
  await mkdir(join(pluginRoot, ".claude-plugin"), { recursive: true });
  await mkdir(join(pluginRoot, "skills", "ship-it"), { recursive: true });
  await writeFile(
    join(pluginRoot, ".claude-plugin", "plugin.json"),
    JSON.stringify({ name: "fixture", description: "Fixture plugin" }),
  );
  await writeFile(
    join(pluginRoot, "skills", "ship-it", "SKILL.md"),
    "---\nname: ship-it\ndescription: Ship changes safely\n---\n\n# Ship It\n\nUse $ARGUMENTS when shipping.\n",
  );
  return root;
}

async function cavemanPluginFixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "ish-caveman-plugin-"));
  const pluginRoot = join(root, "caveman");
  await mkdir(join(pluginRoot, ".claude-plugin"), { recursive: true });
  await mkdir(join(pluginRoot, "skills", "caveman"), { recursive: true });
  await writeFile(
    join(pluginRoot, ".claude-plugin", "plugin.json"),
    JSON.stringify({ name: "caveman", description: "Caveman plugin" }),
  );
  await writeFile(
    join(pluginRoot, "skills", "caveman", "SKILL.md"),
    "---\nname: caveman\ndescription: Ultra-compressed communication mode\n---\n\n# Caveman\n\nSpeak concise.\n",
  );
  return root;
}
