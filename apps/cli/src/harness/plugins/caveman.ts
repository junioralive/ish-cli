import { readFile } from "node:fs/promises";
import { dim, fg, getTheme, sampleGradient } from "agentish-ui";
import { loadInstalledPlugins } from "../claude-plugin-loader.js";
import { getCavemanMode, peekCavemanMode, setCavemanMode, type CavemanMode } from "../state.js";
import { parseFrontmatter, stripFrontmatter } from "../plugin-utils.js";
import type { Conversation } from "../../agent/conversation.js";
import type { IshPlugin, IshSlashCommand } from "../types.js";

const VALID_MODES = new Set<CavemanMode>([
  "off",
  "lite",
  "full",
  "ultra",
  "wenyan-lite",
  "wenyan",
  "wenyan-ultra",
]);

/** Native ish caveman mode - works without Claude hook runtime. */
export function cavemanPlugin(): IshPlugin {
  return {
    id: "ish/caveman",
    name: "Caveman mode",
    version: "0.1.0",
    description: "Ultra-compressed communication mode",
    slashCommands: [cavemanSlash()],
    hooks: {
      onInit: async (ctx) => refreshCaveman(ctx.convo),
      onTurnStart: async (_input, ctx) => refreshCaveman(ctx.convo),
    },
  };
}

function cavemanSlash(): IshSlashCommand {
  return {
    name: "caveman",
    spec: { name: "/caveman", arg: "[lite|full|ultra|off]", desc: "Toggle caveman communication mode" },
    run: async (ctx, arg) => {
      const mode = parseCavemanArg(arg);
      await setCavemanMode(mode);
      await refreshCaveman(ctx.convo);
      if (mode === "off") {
        process.stdout.write(`\n  ${dim("caveman mode off", ctx.caps)}\n\n`);
      } else {
        process.stdout.write(
          `\n  ${dim("caveman", ctx.caps)} ${fg(mode, sampleGradient(getTheme().accent, 0.3), ctx.caps)}\n\n`,
        );
      }
      return "handled";
    },
  };
}

async function refreshCaveman(convo: Conversation): Promise<void> {
  const mode = await getCavemanMode();
  if (mode === "off") {
    convo.clearPluginInstruction("caveman");
    return;
  }
  convo.injectPluginInstruction(await loadCavemanRules(mode), "caveman");
}

function parseCavemanArg(arg: string): CavemanMode {
  const value = arg.trim().toLowerCase();
  if (!value || value === "on") return "full";
  if (value === "wenyan-full") return "wenyan";
  if (VALID_MODES.has(value as CavemanMode)) return value as CavemanMode;
  return "full";
}

export async function buildCavemanSystemPrompt(): Promise<string> {
  const mode = await getCavemanMode();
  if (mode === "off") return "";
  return loadCavemanRules(mode);
}

async function loadCavemanRules(mode: CavemanMode): Promise<string> {
  const installed = await loadInstalledPlugins();
  const caveman = installed.find((p) => p.name === "caveman");
  if (caveman) {
    const skill = caveman.components.find((c) => c.kind === "skill" && c.name === "caveman");
    if (skill) {
      const raw = await readFile(skill.path, "utf8");
      return filterSkillForMode(stripFrontmatter(raw), mode);
    }
  }
  return fallbackRules(mode);
}

function filterSkillForMode(body: string, mode: CavemanMode): string {
  const label = mode === "wenyan" ? "wenyan-full" : mode;
  return `CAVEMAN MODE ACTIVE - level: ${label}\n\n${body}`;
}

function fallbackRules(mode: CavemanMode): string {
  return (
    `CAVEMAN MODE ACTIVE - level: ${mode}\n\n` +
    "Respond terse like smart caveman. All technical substance stay. Only fluff die.\n" +
    "Drop articles/filler/pleasantries/hedging. Fragments OK. Code blocks unchanged.\n" +
    'Off: "/caveman off" or "normal mode".'
  );
}

export async function cavemanStatusLabel(): Promise<string | null> {
  const mode = peekCavemanMode();
  if (mode === "off") return null;
  return `[CAVEMAN:${mode.toUpperCase()}]`;
}
