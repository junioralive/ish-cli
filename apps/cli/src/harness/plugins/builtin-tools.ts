import { TOOL_DEFINITIONS } from "../../tools/definitions.js";
import { runNativeTool } from "../../tools/native.js";
import { classifyTool } from "../../tools/policy.js";
import type { IshPlugin } from "../types.js";

/** Core file + shell tools shipped with ish. */
export function builtinToolsPlugin(): IshPlugin {
  return {
    id: "ish/builtin-tools",
    name: "Built-in tools",
    version: "0.1.0",
    description: "read, list, grep, edit, write, and run_command for the current project",
    tools: TOOL_DEFINITIONS.map((definition) => {
      const name = definition.function.name;
      return {
        definition,
        policyAction: classifyTool(name),
        execute: (_args, ctx) => runNativeTool(name, JSON.stringify(_args), ctx),
      };
    }),
  };
}
