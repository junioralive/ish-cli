import type { SlashCommandSpec } from "agentish-ui";
import type { ToolDefinition } from "../provider/types.js";
import { classifyTool, type ToolAction } from "../tools/policy.js";
import type { ToolResult, ToolRunContext } from "../tools/native.js";
import type { Json } from "../tools/paths.js";
import type {
  HarnessTurnContext,
  IshPlugin,
  IshSlashCommand,
  IshTool,
  SlashContext,
  SlashOutcome,
} from "./types.js";

interface SlashEntry {
  spec: SlashCommandSpec;
  names: Set<string>;
  run: IshSlashCommand["run"];
}

/** Central registry for ish plugins - tools, slash commands, hooks, prompt extensions. */
export class PluginRegistry {
  private readonly plugins = new Map<string, IshPlugin>();
  private readonly tools = new Map<string, IshTool>();
  private readonly slash = new Map<string, SlashEntry>();

  register(plugin: IshPlugin): void {
    if (this.plugins.has(plugin.id)) {
      throw new Error(`Plugin already registered: ${plugin.id}`);
    }
    this.plugins.set(plugin.id, plugin);

    for (const tool of plugin.tools ?? []) {
      const name = tool.definition.function.name;
      if (this.tools.has(name)) {
        throw new Error(`Tool name collision: ${name} (plugin ${plugin.id})`);
      }
      this.tools.set(name, tool);
    }

    for (const cmd of plugin.slashCommands ?? []) {
      this.registerSlashEntry(cmd);
    }
  }

  private registerSlashEntry(cmd: IshSlashCommand): void {
    const names = new Set([cmd.name, ...(cmd.aliases ?? [])]);
    for (const n of names) {
      if (this.slash.has(n)) {
        throw new Error(`Slash command collision: /${n}`);
      }
    }
    const entry: SlashEntry = { spec: cmd.spec, names, run: cmd.run };
    for (const n of names) this.slash.set(n, entry);
  }

  list(): IshPlugin[] {
    return [...this.plugins.values()];
  }

  get(id: string): IshPlugin | undefined {
    return this.plugins.get(id);
  }

  toolDefinitions(): ToolDefinition[] {
    return [...this.tools.values()].map((t) => t.definition);
  }

  toolPolicyAction(name: string): ToolAction | undefined {
    return this.tools.get(name)?.policyAction ?? (this.tools.has(name) ? classifyTool(name) : undefined);
  }

  hasTool(name: string): boolean {
    return this.tools.has(name);
  }

  addTool(tool: IshTool): void {
    const name = tool.definition.function.name;
    if (this.tools.has(name)) return;
    this.tools.set(name, tool);
  }

  removeTool(name: string): void {
    this.tools.delete(name);
  }

  async runTool(name: string, rawArgs: string, ctx: ToolRunContext): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) return { name, ok: false, content: `Unknown tool: ${name}` };
    const args = parseToolArgs(rawArgs);
    return tool.execute(args, ctx);
  }

  slashCommands(): SlashCommandSpec[] {
    const seen = new Set<SlashEntry>();
    const out: SlashCommandSpec[] = [];
    for (const entry of this.slash.values()) {
      if (seen.has(entry)) continue;
      seen.add(entry);
      out.push(entry.spec);
    }
    return out;
  }

  async dispatchSlash(input: string, ctx: SlashContext): Promise<SlashOutcome | null> {
    const body = input.slice(1).trim();
    const space = body.indexOf(" ");
    const cmd = (space === -1 ? body : body.slice(0, space)).toLowerCase();
    const arg = (space === -1 ? "" : body.slice(space + 1)).trim();
    const entry = this.slash.get(cmd);
    if (!entry) return null;
    return entry.run(ctx, arg);
  }

  systemPromptExtensions(): string {
    return this.list()
      .map((p) => p.systemPrompt?.trim())
      .filter(Boolean)
      .join("\n\n");
  }

  async runHook(
    hook: keyof NonNullable<IshPlugin["hooks"]>,
    ctx: HarnessTurnContext,
    input?: string,
  ): Promise<void> {
    for (const plugin of this.list()) {
      const fn = plugin.hooks?.[hook];
      if (!fn) continue;
      if (hook === "onTurnStart") {
        await (fn as NonNullable<IshPlugin["hooks"]>["onTurnStart"])!(input ?? "", ctx);
      } else {
        await (fn as NonNullable<IshPlugin["hooks"]>["onInit"])!(ctx);
      }
    }
  }

  async init(ctx: HarnessTurnContext): Promise<void> {
    await this.runHook("onInit", ctx);
  }

  async turnStart(input: string, ctx: HarnessTurnContext): Promise<void> {
    await this.runHook("onTurnStart", ctx, input);
  }

  async turnEnd(ctx: HarnessTurnContext): Promise<void> {
    for (const plugin of this.list()) {
      await plugin.hooks?.onTurnEnd?.(ctx);
    }
  }
}

function parseToolArgs(raw: string): Json {
  try {
    return JSON.parse(raw || "{}") as Json;
  } catch {
    return {};
  }
}
