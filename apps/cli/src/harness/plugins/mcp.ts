import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { readFileSync as syncRead } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { bold, dim, fg, getTheme, gradientText, sampleGradient } from "agentish-ui";
import type { ToolDefinition } from "../../provider/types.js";
import type { ToolAction } from "../../tools/policy.js";
import type { Json } from "../../tools/paths.js";
import type { McpCallResult, McpClient, McpServerSpec, McpTool } from "../mcp/client.js";
import { StdioMcpClient } from "../mcp/client.js";
import type { PluginRegistry } from "../registry.js";
import { slug } from "../plugin-utils.js";
import type { IshPlugin, IshTool } from "../types.js";

const CONFIG_PATH = join(homedir(), ".ish", "mcp.json");
const CACHE_PATH = join(homedir(), ".ish", "mcp-tools-cache.json");

export interface McpBridgeConfig {
  servers?: Record<string, McpBridgeServerConfig>;
}

export interface McpBridgeServerConfig extends McpServerSpec {
  policyAction?: ToolAction;
  toolPolicies?: Record<string, ToolAction>;
}

export type McpClientFactory = (id: string, spec: McpServerSpec) => McpClient;

interface CachedToolEntry {
  serverId: string;
  toolName: string;
  ishName: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  policyAction?: ToolAction;
}

interface McpToolCache {
  tools: CachedToolEntry[];
}

interface ConnectedServer {
  id: string;
  config: McpBridgeServerConfig;
  client: McpClient;
  tools: McpTool[];
}

let activeBridge: LazyMcpBridge | null = null;

export function getMcpBridge(): LazyMcpBridge | null {
  return activeBridge;
}

/** Lazy MCP bridge - connects on first tool use or /reload-plugins, not at boot. */
export class LazyMcpBridge {
  private connected: ConnectedServer[] = [];
  private connecting: Promise<void> | null = null;
  private readonly registeredNames = new Set<string>();

  constructor(
    private readonly config: McpBridgeConfig,
    private readonly registry: PluginRegistry,
    private readonly clientFactory: McpClientFactory = (id, spec) => new StdioMcpClient(id, spec),
  ) {}

  plugin(): IshPlugin {
    return {
      id: "ish/mcp-bridge",
      name: "MCP bridge",
      version: "0.1.0",
      description: "MCP server tools (lazy-loaded)",
      tools: this.cachedTools(),
      slashCommands: [
        {
          name: "mcp",
          spec: { name: "/mcp", desc: "List MCP servers and tools" },
          run: async (ctx) => {
            await this.ensureConnected();
            const configured = Object.keys(this.config.servers ?? {});
            process.stdout.write(`\n  ${bold(gradientText("mcp", ctx.caps), ctx.caps)}\n\n`);
            process.stdout.write(`  ${dim(`config: ${CONFIG_PATH}`, ctx.caps)}\n`);
            if (configured.length === 0) {
              process.stdout.write(`\n  ${dim("(no servers in config - add to ~/.ish/mcp.json or enable plugin MCP)", ctx.caps)}\n\n`);
              return "handled";
            }
            process.stdout.write(
              `  ${dim(`${configured.length} configured · ${this.connected.length} connected`, ctx.caps)}\n\n`,
            );
            if (this.connected.length === 0) {
              process.stdout.write(`  ${dim("(servers configured but none connected yet - tools load on first use)", ctx.caps)}\n\n`);
              return "handled";
            }
            for (const server of this.connected) {
              process.stdout.write(`  ${fg(server.id, sampleGradient(getTheme().accent, 0.25), ctx.caps)} ${dim(`${server.tools.length} tools`, ctx.caps)}\n`);
              for (const tool of server.tools) {
                process.stdout.write(`    ${prefixedToolName(server.id, tool.name)}`);
                if (tool.description) process.stdout.write(` ${dim(tool.description, ctx.caps)}`);
                process.stdout.write("\n");
              }
            }
            process.stdout.write("\n");
            return "handled";
          },
        },
      ],
    };
  }

  async ensureConnected(): Promise<void> {
    if (this.connected.length > 0) return;
    if (this.connecting) return this.connecting;
    this.connecting = this.connectAll();
    try {
      await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  async reload(): Promise<void> {
    this.disconnect();
    await this.ensureConnected();
  }

  private async connectAll(): Promise<void> {
    const cache: CachedToolEntry[] = [];

    for (const [id, serverConfig] of Object.entries(this.config.servers ?? {})) {
      let client: McpClient | null = null;
      try {
        client = this.clientFactory(id, { ...serverConfig, timeoutMs: serverConfig.timeoutMs ?? 3_000 });
        const tools = await client.listTools();
        this.connected.push({ id, config: serverConfig, client, tools });
        for (const tool of tools) {
          const ishName = uniqueToolName(id, tool.name, this.registeredNames);
          this.registry.addTool(this.toIshTool(id, serverConfig, client, tool, ishName));
          cache.push({
            serverId: id,
            toolName: tool.name,
            ishName,
            description: tool.description,
            inputSchema: tool.inputSchema,
            policyAction: serverConfig.toolPolicies?.[tool.name] ?? serverConfig.policyAction,
          });
        }
      } catch {
        client?.close();
      }
    }

    await writeToolCache(cache);
  }

  private disconnect(): void {
    for (const server of this.connected) server.client.close();
    this.connected = [];
    for (const name of this.registeredNames) this.registry.removeTool(name);
    this.registeredNames.clear();
  }

  private cachedTools(): IshTool[] {
    const cache = readToolCache();
    return cache.tools.map((entry) => ({
      definition: {
        type: "function",
        function: {
          name: entry.ishName,
          description: entry.description ?? `MCP tool ${entry.toolName} from ${entry.serverId}`,
          parameters: entry.inputSchema ?? { type: "object", properties: {} },
        },
      },
      policyAction: entry.policyAction ?? "run",
      execute: async (args: Json) => {
        await this.ensureConnected();
        const server = this.connected.find((s) => s.id === entry.serverId);
        if (!server) {
          return { name: entry.ishName, ok: false, content: `MCP server not connected: ${entry.serverId}` };
        }
        const result = await server.client.callTool(entry.toolName, args);
        return {
          name: entry.ishName,
          ok: result.isError !== true,
          content: formatMcpResult(result),
        };
      },
    }));
  }

  private toIshTool(
    serverId: string,
    config: McpBridgeServerConfig,
    client: McpClient,
    tool: McpTool,
    name: string,
  ): IshTool {
    this.registeredNames.add(name);
    return {
      definition: toToolDefinition(name, serverId, tool),
      policyAction: config.toolPolicies?.[tool.name] ?? config.policyAction ?? "run",
      execute: async (args: Json) => {
        const result = await client.callTool(tool.name, args);
        return { name, ok: result.isError !== true, content: formatMcpResult(result) };
      },
    };
  }
}

export async function loadMcpBridgeConfig(path = CONFIG_PATH): Promise<McpBridgeConfig | null> {
  try {
    await access(path);
  } catch {
    return null;
  }
  try {
    return JSON.parse(await readFile(path, "utf8")) as McpBridgeConfig;
  } catch {
    return null;
  }
}

export function mergeMcpBridgeConfigs(...configs: Array<McpBridgeConfig | null | undefined>): McpBridgeConfig {
  const servers: Record<string, McpBridgeServerConfig> = {};
  for (const config of configs) {
    for (const [name, server] of Object.entries(config?.servers ?? {})) {
      servers[uniqueServerName(name, servers)] = server;
    }
  }
  return { servers };
}

export function attachLazyMcpBridge(
  registry: PluginRegistry,
  config: McpBridgeConfig | null,
  clientFactory?: McpClientFactory,
): LazyMcpBridge | null {
  const servers = Object.keys(config?.servers ?? {});
  if (servers.length === 0) return null;
  activeBridge = new LazyMcpBridge(config ?? {}, registry, clientFactory);
  registry.register(activeBridge.plugin());
  return activeBridge;
}

/** Eager connect helper used in unit tests. */
export async function createMcpBridgePlugin(
  config?: McpBridgeConfig | null,
  clientFactory: McpClientFactory = (id, spec) => new StdioMcpClient(id, spec),
): Promise<{ plugin: IshPlugin; tools: IshTool[] } | null> {
  const resolved = config === undefined ? await loadMcpBridgeConfig() : config;
  if (!resolved || Object.keys(resolved.servers ?? {}).length === 0) return null;

  const connected: ConnectedServer[] = [];
  const tools: IshTool[] = [];
  const used = new Set<string>();

  for (const [id, serverConfig] of Object.entries(resolved.servers ?? {})) {
    const client = clientFactory(id, serverConfig);
    const listed = await client.listTools();
    connected.push({ id, config: serverConfig, client, tools: listed });
    for (const tool of listed) {
      const name = uniqueToolName(id, tool.name, used);
      tools.push({
        definition: toToolDefinition(name, id, tool),
        policyAction: serverConfig.toolPolicies?.[tool.name] ?? serverConfig.policyAction ?? "run",
        execute: async (args: Json) => {
          const result = await client.callTool(tool.name, args);
          return { name, ok: result.isError !== true, content: formatMcpResult(result) };
        },
      });
    }
  }

  return {
    plugin: {
      id: "ish/mcp-bridge",
      name: "MCP bridge",
      version: "0.1.0",
      description: "MCP server tools",
      tools,
    },
    tools,
  };
}

function toToolDefinition(name: string, serverId: string, tool: McpTool): ToolDefinition {
  return {
    type: "function",
    function: {
      name,
      description: tool.description ?? `Call MCP tool ${tool.name} from plugin server ${serverId}`,
      parameters: tool.inputSchema ?? { type: "object", properties: {} },
    },
  };
}

export function prefixedToolName(serverId: string, toolName: string): string {
  return `mcp_${slug(serverId)}_${slug(toolName)}`.slice(0, 64);
}

function uniqueServerName(name: string, servers: Record<string, McpBridgeServerConfig>): string {
  if (!servers[name]) return name;
  let suffix = 2;
  let next = `${name}_${suffix}`;
  while (servers[next]) next = `${name}_${++suffix}`;
  return next;
}

function uniqueToolName(serverId: string, toolName: string, used: Set<string>): string {
  const base = prefixedToolName(serverId, toolName);
  let name = base;
  let suffix = 2;
  while (used.has(name)) {
    const marker = `_${suffix++}`;
    name = `${base.slice(0, 64 - marker.length)}${marker}`;
  }
  used.add(name);
  return name;
}

function formatMcpResult(result: McpCallResult): string {
  const content = result.content;
  if (Array.isArray(content) && content.length > 0) {
    return content
      .map((item) => {
        if (item.type === "text" && typeof item.text === "string") return item.text;
        return JSON.stringify(item);
      })
      .join("\n");
  }
  return JSON.stringify(result);
}

function readToolCache(): McpToolCache {
  try {
    return JSON.parse(syncRead(CACHE_PATH, "utf8")) as McpToolCache;
  } catch {
    return { tools: [] };
  }
}

async function writeToolCache(tools: CachedToolEntry[]): Promise<void> {
  try {
    await mkdir(dirname(CACHE_PATH), { recursive: true });
    await writeFile(CACHE_PATH, JSON.stringify({ tools }, null, 2));
  } catch {
    // Non-fatal.
  }
}
