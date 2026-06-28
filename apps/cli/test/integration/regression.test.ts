import assert from "node:assert/strict";
import test from "node:test";
import { PluginRegistry } from "../../src/harness/registry.js";
import { LazyMcpBridge } from "../../src/harness/plugins/mcp.js";
import type { McpClient } from "../../src/harness/mcp/client.js";

test("lazy MCP bridge does not connect until ensureConnected", async () => {
  let connectCount = 0;
  const registry = new PluginRegistry();
  const bridge = new LazyMcpBridge(
    { servers: { "demo/server": { command: "fake-mcp" } } },
    registry,
    (): McpClient => {
      connectCount += 1;
      return {
        listTools: async () => [
          {
            name: "ping",
            description: "ping",
            inputSchema: { type: "object", properties: {} },
          },
        ],
        callTool: async () => ({ content: [{ type: "text", text: "pong" }] }),
        close: () => {},
      };
    },
  );
  registry.register(bridge.plugin());
  assert.equal(connectCount, 0);

  await bridge.ensureConnected();
  assert.equal(connectCount, 1);
});
