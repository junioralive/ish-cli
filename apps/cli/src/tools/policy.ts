import type { Capabilities } from "agentish-ui";
import { pickConfirm } from "agentish-ui";
import { getConfirmBridge } from "../cli/confirm-bridge.js";
import { tryGetHarness } from "../harness/global.js";

export type PolicyMode = "ask" | "accept-edits" | "read-only";

export type ToolAction = "read" | "list" | "grep" | "edit" | "write" | "run";

const WRITE_TOOLS = new Set(["write_file", "edit_file"]);
const RUN_TOOLS = new Set(["run_command"]);
const READ_TOOLS = new Set(["read_file", "list_files", "grep_files"]);

export function classifyTool(name: string): ToolAction {
  if (name === "read_file") return "read";
  if (name === "list_files") return "list";
  if (name === "grep_files") return "grep";
  if (name === "edit_file") return "edit";
  if (name === "write_file") return "write";
  if (name === "run_command") return "run";
  return "read";
}

export interface PolicyDecision {
  allowed: boolean;
  needsConfirm: boolean;
  reason?: string;
}

export class ToolPolicy {
  constructor(private mode: PolicyMode = "ask") {}

  getMode(): PolicyMode {
    return this.mode;
  }

  setMode(mode: PolicyMode): void {
    this.mode = mode;
  }

  evaluate(toolName: string): PolicyDecision {
    const action = resolveToolAction(toolName);
    if (!action) {
      return { allowed: false, needsConfirm: false, reason: `Unknown tool: ${toolName}` };
    }

    if (action === "read" || action === "list" || action === "grep") {
      return { allowed: true, needsConfirm: false };
    }

    if (this.mode === "read-only") {
      return {
        allowed: false,
        needsConfirm: false,
        reason: "Read-only mode: writes and commands are disabled.",
      };
    }

    if (action === "edit" || action === "write") {
      if (this.mode === "accept-edits") {
        return { allowed: true, needsConfirm: false };
      }
      return { allowed: true, needsConfirm: true };
    }

    if (action === "run") {
      return { allowed: true, needsConfirm: true };
    }

    return { allowed: true, needsConfirm: false };
  }
}

function resolveToolAction(toolName: string): ToolAction | undefined {
  const harness = tryGetHarness();
  if (harness?.hasTool(toolName)) {
    return harness.toolPolicyAction(toolName);
  }
  if (READ_TOOLS.has(toolName) || WRITE_TOOLS.has(toolName) || RUN_TOOLS.has(toolName)) {
    return classifyTool(toolName);
  }
  return undefined;
}

/** Human-readable label for a tool approval prompt. */
export function toolConfirmTitle(toolName: string): string {
  if (toolName === "write_file") return "Write file";
  if (toolName === "edit_file") return "Edit file";
  if (toolName === "run_command") return "Run command";
  return toolName;
}

/** Prompt the user to confirm a destructive action in the terminal. */
export async function confirmAction(label: string, detail: string, caps: Capabilities): Promise<boolean> {
  if (!caps.tty) return false;
  const bridge = getConfirmBridge();
  if (bridge) return bridge.request(label, detail);
  return pickConfirm({ caps, title: label, detail });
}
