import { dim, fg, getTheme, sampleGradient } from "agentish-ui";
import type { Capabilities } from "agentish-ui";
import type { Conversation } from "../../agent/conversation.js";
import { getPlanMode, peekPlanMode, setPlanMode } from "../state.js";
import type { IshPlugin, IshSlashCommand } from "../types.js";

const PLAN_INSTRUCTION = `PLAN MODE ACTIVE

You are in planning mode. The user wants to design the work before any execution.

Rules:
- Discuss approach, tradeoffs, and open questions with the user.
- Maintain a living plan at plan.md in the project root (create it if missing).
- Structure plan.md with: goal, context, phases/tasks, risks, and acceptance criteria.
- Prefer read-only exploration (read, search, list) to understand the codebase.
- Do NOT edit source files, run shell commands that mutate state, or ship changes until the user explicitly approves the plan.
- When the plan is ready, ask the user to review plan.md and say when to execute.

Exit plan mode: user runs /plan or Shift+Tab.`;

/** Native plan-before-build mode. */
export function planPlugin(): IshPlugin {
  return {
    id: "ish/plan",
    name: "Plan mode",
    version: "0.1.0",
    description: "Plan in plan.md before executing changes",
    slashCommands: [planSlash()],
    hooks: {
      onInit: async (ctx) => refreshPlan(ctx.convo),
      onTurnStart: async (_input, ctx) => refreshPlan(ctx.convo),
    },
  };
}

function planSlash(): IshSlashCommand {
  return {
    name: "plan",
    spec: { name: "/plan", desc: "Toggle plan mode (Shift+Tab)" },
    run: async (ctx, arg) => {
      const value = arg.trim().toLowerCase();
      let enabled: boolean;
      if (value === "on") enabled = true;
      else if (value === "off") enabled = false;
      else enabled = !(await getPlanMode());

      await setPlanMode(enabled);
      await refreshPlan(ctx.convo);

      if (!enabled) {
        process.stdout.write(`\n  ${dim("plan mode off", ctx.caps)}\n\n`);
      }
      return "handled";
    },
  };
}

export async function refreshPlan(convo: Conversation): Promise<void> {
  const enabled = await getPlanMode();
  if (!enabled) {
    convo.clearPluginInstruction("plan");
    return;
  }
  convo.injectPluginInstruction(PLAN_INSTRUCTION, "plan");
}

/** Footer strip shown below the input box while plan mode is active. */
export function planModeFooter(caps: Capabilities): string {
  const badge = fg(caps.unicode ? "\u25c7 PLAN MODE" : "PLAN MODE", sampleGradient(getTheme().accent, 0.35), caps);
  const hint = dim("planning before executing  \u00b7  /plan or shift+tab to exit", caps);
  return `  ${badge}  ${hint}`;
}

export function peekPlanModeFooter(caps: Capabilities): string | null {
  return peekPlanMode() ? planModeFooter(caps) : null;
}

export async function togglePlanMode(convo: Conversation): Promise<boolean> {
  const enabled = !(await getPlanMode());
  await setPlanMode(enabled);
  await refreshPlan(convo);
  return enabled;
}
