import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Capabilities } from "agentish-ui";
import { createDefaultHarness } from "../src/harness/bootstrap.js";
import { collectPluginMcpConfig, createPluginsFromInstalled, loadPluginsFromFixtureRoot } from "../src/harness/claude-plugin-loader.js";
import { setHarness } from "../src/harness/global.js";
import { PluginRegistry } from "../src/harness/registry.js";
import { builtinToolsPlugin } from "../src/harness/plugins/builtin-tools.js";
import { metaPlugin } from "../src/harness/plugins/meta.js";
import { createMcpBridgePlugin } from "../src/harness/plugins/mcp.js";
import type { McpClient } from "../src/harness/mcp/client.js";
import { ToolPolicy } from "../src/tools/policy.js";

const caps: Capabilities = {
  tty: false,
  motion: false,
  color: false,
  truecolor: false,
  unicode: false,
  columns: 80,
};

test("PluginRegistry registers tools and slash commands", async () => {
  const registry = new PluginRegistry();
  registry.register(builtinToolsPlugin());
  registry.register(metaPlugin(registry));

  const names = registry.toolDefinitions().map((t) => t.function.name);
  assert.ok(names.includes("read_file"));
  assert.ok(names.includes("run_command"));

  const slash = registry.slashCommands().map((c) => c.name);
  assert.ok(slash.includes("/plugins"));
});

test("dispatchSlash runs plugin commands", async () => {
  const registry = new PluginRegistry();
  registry.register({
    id: "test/echo",
    name: "Echo",
    slashCommands: [
      {
        name: "echo-test",
        spec: { name: "/echo-test", desc: "test" },
        run: async () => "handled",
      },
    ],
  });

  const outcome = await registry.dispatchSlash("/echo-test", {
    client: {} as never,
    convo: {} as never,
    caps,
    session: { id: "s", name: "n", setId: () => {}, setName: () => {}, markDirty: () => {}, persist: async () => {} },
  });
  assert.equal(outcome, "handled");
  assert.equal(await registry.dispatchSlash("/missing", {} as never), null);
});

test("plugin tools inherit policyAction buckets", () => {
  const registry = new PluginRegistry();
  registry.register(builtinToolsPlugin());
  setHarness(registry);

  const policy = new ToolPolicy("ask");
  assert.deepEqual(policy.evaluate("read_file"), { allowed: true, needsConfirm: false });
  assert.deepEqual(policy.evaluate("edit_file"), { allowed: true, needsConfirm: true });

  registry.register({
    id: "test/custom-run",
    name: "Custom",
    tools: [
      {
        definition: {
          type: "function",
          function: { name: "deploy_app", description: "deploy", parameters: { type: "object", properties: {} } },
        },
        policyAction: "run",
        execute: async () => ({ name: "deploy_app", ok: true, content: "ok" }),
      },
    ],
  });

  assert.deepEqual(policy.evaluate("deploy_app"), { allowed: true, needsConfirm: true });
});

test("createDefaultHarness loads builtins without plugin scan", async () => {
  const registry = await createDefaultHarness({ plugins: false, mcp: false, userPlugins: false, skipRegistry: true });
  assert.ok(registry.get("ish/builtin-tools"));
  assert.ok(registry.get("ish/meta"));
  assert.ok(registry.toolDefinitions().length >= 6);
});

test("MCP bridge exposes discovered server tools", async () => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const result = await createMcpBridgePlugin(
    {
      servers: {
        linear: {
          command: "fake-linear",
          policyAction: "read",
          toolPolicies: { create_issue: "run" },
        },
      },
    },
    (): McpClient => ({
      listTools: async () => [
        {
          name: "search_issues",
          description: "Search Linear issues",
          inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
        },
        {
          name: "create_issue",
          description: "Create a Linear issue",
          inputSchema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
        },
      ],
      callTool: async (name, args) => {
        calls.push({ name, args });
        return { content: [{ type: "text", text: `called ${name}` }] };
      },
      close: () => {},
    }),
  );

  assert.ok(result);
  const registry = new PluginRegistry();
  registry.register(result.plugin);
  setHarness(registry);

  const toolNames = registry.toolDefinitions().map((t) => t.function.name);
  assert.deepEqual(toolNames, ["mcp_linear_search_issues", "mcp_linear_create_issue"]);

  const policy = new ToolPolicy("ask");
  assert.deepEqual(policy.evaluate("mcp_linear_search_issues"), { allowed: true, needsConfirm: false });
  assert.deepEqual(policy.evaluate("mcp_linear_create_issue"), { allowed: true, needsConfirm: true });

  const run = await registry.runTool("mcp_linear_search_issues", JSON.stringify({ query: "bug" }), {
    policy,
    caps,
  });
  assert.equal(run.ok, true);
  assert.equal(run.content, "called search_issues");
  assert.deepEqual(calls, [{ name: "search_issues", args: { query: "bug" } }]);
});

test("installed plugin loader exposes Claude-style slash commands", async () => {
  const root = await claudePluginFixture();
  const records = await loadPluginsFromFixtureRoot(root);
  assert.equal(records.length, 1);
  assert.equal(records[0]!.name, "fixture");

  const plugins = await createPluginsFromInstalled({ skipRegistry: true, pluginDirs: [join(root, "fixture")] });
  assert.equal(plugins.length, 1);
  const slash = plugins[0]!.slashCommands?.map((c) => c.name) ?? [];
  assert.ok(slash.includes("fixture:ship-it"));
  assert.ok(slash.includes("fixture:review"));
  assert.ok(slash.includes("fixture:critic"));
});

test("plugin MCP config uses plugin-scoped server ids", async () => {
  const root = await claudePluginFixture();
  const config = await collectPluginMcpConfig({ skipRegistry: true, pluginDirs: [join(root, "fixture")] });
  assert.deepEqual(Object.keys(config.servers ?? {}), ["fixture/local_server"]);
  assert.equal(config.servers?.["fixture/local_server"]?.command, join(root, "fixture", "bin", "server.js"));
});

async function claudePluginFixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "ish-claude-plugin-"));
  const pluginRoot = join(root, "fixture");
  await mkdir(join(pluginRoot, ".claude-plugin"), { recursive: true });
  await mkdir(join(pluginRoot, "skills", "ship-it"), { recursive: true });
  await mkdir(join(pluginRoot, "commands"), { recursive: true });
  await mkdir(join(pluginRoot, "agents"), { recursive: true });
  await mkdir(join(pluginRoot, "bin"), { recursive: true });
  await writeFile(
    join(pluginRoot, ".claude-plugin", "plugin.json"),
    JSON.stringify({ name: "fixture", description: "Fixture plugin" }),
  );
  await writeFile(
    join(pluginRoot, "skills", "ship-it", "SKILL.md"),
    "---\nname: ship-it\ndescription: Ship changes safely\n---\n\n# Ship It\n",
  );
  await writeFile(
    join(pluginRoot, "commands", "review.md"),
    "---\ndescription: Review current work\n---\n\n# Review\n",
  );
  await writeFile(
    join(pluginRoot, "agents", "critic.md"),
    "---\nname: critic\ndescription: Critique a plan\n---\n\n# Critic\n",
  );
  await writeFile(join(pluginRoot, "bin", "server.js"), "console.log('mcp');");
  await writeFile(
    join(pluginRoot, ".mcp.json"),
    JSON.stringify({
      "local-server": {
        command: "${CLAUDE_PLUGIN_ROOT}/bin/server.js",
        args: ["--root", "${CLAUDE_PLUGIN_ROOT}"],
      },
    }),
  );
  return root;
}
