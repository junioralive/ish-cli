import type { SlashCommandSpec } from "agentish-ui";

/** Commands offered in the interactive `/` menu. */
export const SLASH_COMMANDS: SlashCommandSpec[] = [
  { name: "/model", arg: "[id]", desc: "Switch model (arrow keys to pick)" },
  { name: "/theme", arg: "[name]", desc: "Switch color theme" },
  { name: "/policy", arg: "[mode]", desc: "Tool policy: ask, accept-edits, read-only" },
  { name: "/plan", desc: "Toggle plan mode (Shift+Tab)" },
  { name: "/compact", desc: "Summarize context at a task boundary" },
  { name: "/resume", desc: "Pick a saved session to resume" },
  { name: "/rename", arg: "<name>", desc: "Rename the current session" },
  { name: "/rewind", arg: "[turns]", desc: "Drop recent conversation turns" },
  { name: "/clear", desc: "Start a fresh conversation" },
  { name: "/shortcuts", desc: "Show keyboard shortcuts" },
  { name: "/help", desc: "Show all commands" },
  { name: "/exit", desc: "Quit ish" },
];

export const POLICY_MODES = ["ask", "accept-edits", "read-only"] as const;

/** Bare `/` menu - core workflow + plugin management only. */
export const DEFAULT_SLASH_MENU_NAMES = [
  "/model",
  "/theme",
  "/policy",
  "/plan",
  "/compact",
  "/resume",
  "/rename",
  "/rewind",
  "/clear",
  "/shortcuts",
  "/help",
  "/exit",
  "/plugins",
  "/plugin",
  "/reload-plugins",
  "/mcp",
] as const;

export function buildDefaultSlashMenu(commands: SlashCommandSpec[]): SlashCommandSpec[] {
  const byName = new Map(commands.map((c) => [c.name, c]));
  return DEFAULT_SLASH_MENU_NAMES.flatMap((name) => {
    const cmd = byName.get(name);
    return cmd ? [cmd] : [];
  });
}
