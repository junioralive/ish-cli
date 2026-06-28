import type { Capabilities } from "agentish-ui";
import type { SlashCommandSpec } from "agentish-ui";
import type { Conversation } from "../agent/conversation.js";
import type { IshClient } from "../provider/client.js";
import type { ToolDefinition } from "../provider/types.js";
import type { ToolAction } from "../tools/policy.js";
import type { ToolResult, ToolRunContext } from "../tools/native.js";
import type { Json } from "../tools/paths.js";

export type SlashOutcome = "handled" | "exit" | "unknown";

export interface SessionHandle {
  id: string;
  name: string;
  setId: (id: string) => void;
  setName: (name: string) => void;
  markDirty: () => void;
  persist: () => Promise<void>;
}

export interface SlashContext {
  client: IshClient;
  convo: Conversation;
  caps: Capabilities;
  session: SessionHandle;
}

/** Metadata + capabilities exported by an ish plugin. */
export interface IshPlugin {
  id: string;
  name: string;
  version?: string;
  description?: string;
  /** Extra system prompt text merged into the agent context. */
  systemPrompt?: string;
  tools?: IshTool[];
  slashCommands?: IshSlashCommand[];
  hooks?: IshPluginHooks;
}

/** One callable tool registered by a plugin. */
export interface IshTool {
  definition: ToolDefinition;
  /** Policy bucket used by ToolPolicy when the tool name is unknown. */
  policyAction?: ToolAction;
  execute: (args: Json, ctx: ToolRunContext) => Promise<ToolResult>;
}

/** One slash command registered by a plugin. */
export interface IshSlashCommand {
  spec: SlashCommandSpec;
  /** Command name without leading slash, e.g. "plugins". */
  name: string;
  aliases?: string[];
  run: (ctx: SlashContext, arg: string) => Promise<SlashOutcome>;
}

export interface HarnessTurnContext {
  client: IshClient;
  convo: Conversation;
  caps: Capabilities;
  cwd: string;
}

export interface IshPluginHooks {
  onInit?: (ctx: HarnessTurnContext) => void | Promise<void>;
  onTurnStart?: (input: string, ctx: HarnessTurnContext) => void | Promise<void>;
  onTurnEnd?: (ctx: HarnessTurnContext) => void | Promise<void>;
}
