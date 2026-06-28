import {
  bold,
  type Capabilities,
  dim,
  fg,
  getTheme,
  gradientText,
  isMacPlatform,
  listThemes,
  pickFromList,
  sampleGradient,
  setTheme,
  THEMES,
} from "agentish-ui";
import type { Conversation } from "../agent/conversation.js";
import { getHarness } from "../harness/global.js";
import type { SessionHandle, SlashContext, SlashOutcome } from "../harness/types.js";
import type { IshClient } from "../provider/client.js";
import {
  defaultSessionName,
  formatSessionCwd,
  formatTimeAgo,
  listSessions,
  loadSession,
  newSessionId,
} from "../session/store.js";
import { POLICY_MODES, SLASH_COMMANDS } from "./registry.js";

export type { SessionHandle, SlashContext, SlashOutcome } from "../harness/types.js";

const POLICY_HINTS: Record<(typeof POLICY_MODES)[number], string> = {
  ask: "confirm before every tool run",
  "accept-edits": "auto-run edits and commands, ask for risky actions",
  "read-only": "search and read only, no writes or shell",
};

function printSlashHelp(caps: Capabilities): void {
  process.stdout.write(`\n  ${bold(gradientText("commands", caps), caps)}\n\n`);

  process.stdout.write(`  ${dim("session", caps)}\n`);
  for (const cmd of SLASH_COMMANDS.filter((c) =>
    ["/model", "/theme", "/policy", "/plan", "/compact", "/resume", "/rename", "/rewind", "/clear"].includes(c.name),
  )) {
    const label = cmd.arg ? `${cmd.name} ${cmd.arg}` : cmd.name;
    process.stdout.write(`    ${fg(label, sampleGradient(getTheme().accent, 0.2), caps)}  ${dim(cmd.desc, caps)}\n`);
  }

  process.stdout.write(`\n  ${dim("plugins & mcp", caps)}\n`);
  for (const label of ["/plugins", "/plugin browse", "/plugin install", "/plugin health", "/reload-plugins", "/mcp"]) {
    const desc =
      label === "/plugins"
        ? "Installed plugins and skills"
        : label === "/plugin browse"
          ? "Browse marketplace plugins"
          : label === "/plugin install"
            ? "Install name@marketplace (interactive when bare)"
            : label === "/plugin health"
              ? "Check installed plugin health"
              : label === "/reload-plugins"
                ? "Reload plugin harness"
                : "List MCP servers and tools";
    process.stdout.write(`    ${fg(label, sampleGradient(getTheme().accent, 0.2), caps)}  ${dim(desc, caps)}\n`);
  }

  process.stdout.write(`\n  ${dim("other", caps)}\n`);
  for (const cmd of SLASH_COMMANDS.filter((c) => ["/shortcuts", "/help", "/exit"].includes(c.name))) {
    process.stdout.write(`    ${fg(cmd.name, sampleGradient(getTheme().accent, 0.2), caps)}  ${dim(cmd.desc, caps)}\n`);
  }

  process.stdout.write(`\n  ${dim("type /c to filter plugin skills", caps)}\n\n`);
}

function printShortcuts(caps: Capabilities): void {
  const mac = isMacPlatform();
  const arrows = caps.unicode ? "\u2191 / \u2193" : "up / down";
  const rows: Array<[string, string]> = [
    ["enter", "send message"],
    [mac ? "option+enter" : "alt+enter", "insert a newline"],
    ["ctrl+j", "insert a newline"],
    ["\\ + enter", "insert a newline"],
    [mac ? "cmd+v" : "ctrl+v", "paste text (large pastes collapse to a chip)"],
    [mac ? "ctrl+v" : "alt+v", "paste an image from the clipboard"],
    ["shift+tab", "toggle plan mode on/off"],
    [arrows, "previous / next prompt in history"],
    ["home / ctrl+a", "jump to start of line"],
    ["end / ctrl+e", "jump to end of line"],
    [mac ? "option+backspace" : "ctrl+w", "delete previous word"],
    ["ctrl+u", "delete to start of line"],
    ["ctrl+k", "delete to end of line"],
    ["ctrl+l", "clear the input"],
    ["ctrl+c", "clear input \u00b7 press twice to exit"],
    ["ctrl+d", "exit when the input is empty"],
  ];

  process.stdout.write(`\n  ${bold(gradientText("keyboard shortcuts", caps), caps)}\n\n`);
  const keyW = Math.max(...rows.map(([k]) => k.length));
  for (const [key, desc] of rows) {
    const padded = key + " ".repeat(keyW - key.length);
    process.stdout.write(`    ${fg(padded, sampleGradient(getTheme().accent, 0.2), caps)}  ${dim(desc, caps)}\n`);
  }
  process.stdout.write("\n");
}

async function pickModel(ctx: SlashContext): Promise<void> {
  let models: string[];
  try {
    models = await ctx.client.listModels();
  } catch {
    models = [ctx.client.model];
  }
  if (models.length === 0) models = [ctx.client.model];

  const chosen = await pickFromList({
    caps: ctx.caps,
    title: "select model",
    status: `current: ${ctx.client.model}`,
    items: models.map((m) => ({ label: m, value: m })),
  });

  if (chosen && chosen !== ctx.client.model) {
    ctx.client.setModel(chosen);
    process.stdout.write(`\n  ${dim("model", ctx.caps)} ${fg(chosen, sampleGradient(getTheme().accent, 0.3), ctx.caps)}\n\n`);
  } else {
    process.stdout.write(`\n  ${dim(`model ${ctx.client.model}`, ctx.caps)}\n\n`);
  }
}

async function pickTheme(ctx: SlashContext): Promise<void> {
  const caps = ctx.caps;
  const bar = (caps.unicode ? "\u2588" : "#").repeat(12);
  const chosen = await pickFromList({
    caps,
    title: "select theme",
    status: `current: ${getTheme().name}`,
    items: listThemes().map((name) => ({
      label: name,
      value: name,
      hint: gradientText(bar, caps, THEMES[name]!.accent),
    })),
  });

  if (chosen) {
    setTheme(chosen);
    process.stdout.write(`\n  ${dim("theme", caps)} ${fg(chosen, sampleGradient(getTheme().accent, 0.3), caps)}\n\n`);
  } else {
    process.stdout.write(`\n  ${dim(`theme ${getTheme().name}`, caps)}\n\n`);
  }
}

async function pickPolicy(ctx: SlashContext): Promise<void> {
  const current = ctx.convo.getPolicyMode();
  const chosen = await pickFromList({
    caps: ctx.caps,
    title: "select policy",
    status: `current: ${current}`,
    items: POLICY_MODES.map((m) => ({
      label: m,
      value: m,
      hint: dim(POLICY_HINTS[m], ctx.caps),
    })),
  });
  if (chosen) {
    ctx.convo.setPolicyMode(chosen as (typeof POLICY_MODES)[number]);
    process.stdout.write(`\n  ${dim("policy", ctx.caps)} ${fg(chosen, sampleGradient(getTheme().accent, 0.3), ctx.caps)}\n\n`);
  }
}

async function resumeSession(ctx: SlashContext, id: string): Promise<boolean> {
  const record = await loadSession(id);
  if (!record) {
    process.stdout.write(`\n  ${fg("Session not found.", getTheme().error, ctx.caps)}\n\n`);
    return false;
  }

  ctx.convo.loadMessages(record.messages);
  await ctx.convo.refreshProjectContext();
  ctx.session.setId(record.meta.id);
  ctx.session.setName(record.meta.name);
  await ctx.session.persist();

  const ago = formatTimeAgo(record.meta.updatedAt);
  process.stdout.write(
    `\n  ${dim("resumed", ctx.caps)} ${fg(record.meta.name, sampleGradient(getTheme().accent, 0.3), ctx.caps)}` +
      `  ${dim(`${ago} · ${formatSessionCwd(record.meta.cwd)}`, ctx.caps)}\n\n`,
  );
  return true;
}

async function pickSession(ctx: SlashContext, title = "select session"): Promise<void> {
  const sessions = await listSessions();
  if (sessions.length === 0) {
    process.stdout.write(`\n  ${dim("(no saved sessions yet - chat and ish will auto-save)", ctx.caps)}\n\n`);
    return;
  }

  const currentId = ctx.session.id;
  const chosen = await pickFromList({
    caps: ctx.caps,
    title,
    status: currentId ? `current: ${currentId}` : undefined,
    items: sessions.map((s) => {
      const active = s.id === currentId;
      const ago = formatTimeAgo(s.updatedAt);
      const where = formatSessionCwd(s.cwd);
      return {
        label: active ? `${s.name} (current)` : s.name,
        value: s.id,
        hint: `${ago} · ${where}`,
      };
    }),
  });

  if (!chosen) {
    process.stdout.write(`\n  ${dim("cancelled.", ctx.caps)}\n\n`);
    return;
  }

  if (chosen === currentId) {
    process.stdout.write(`\n  ${dim("already on this session.", ctx.caps)}\n\n`);
    return;
  }

  await resumeSession(ctx, chosen);
}

/** Handle a slash command typed in the interactive prompt. */
export async function handleSlash(input: string, ctx: SlashContext): Promise<SlashOutcome> {
  const pluginOutcome = await getHarness().dispatchSlash(input, ctx);
  if (pluginOutcome !== null) return pluginOutcome;

  const body = input.slice(1).trim();
  const space = body.indexOf(" ");
  const cmd = (space === -1 ? body : body.slice(0, space)).toLowerCase();
  const arg = (space === -1 ? "" : body.slice(space + 1)).trim();

  switch (cmd) {
    case "help":
    case "?":
      printSlashHelp(ctx.caps);
      return "handled";

    case "shortcuts":
    case "keys":
      printShortcuts(ctx.caps);
      return "handled";

    case "exit":
    case "quit":
      return "exit";

    case "clear":
    case "new":
      ctx.convo.clear();
      ctx.session.setId(newSessionId());
      ctx.session.setName(defaultSessionName());
      await ctx.session.persist();
      process.stdout.write(`\n  ${dim("conversation cleared - new session started.", ctx.caps)}\n\n`);
      return "handled";

    case "compact":
      process.stdout.write(`\n  ${dim("compacting context...", ctx.caps)}\n`);
      await ctx.convo.compact();
      ctx.session.markDirty();
      await ctx.session.persist();
      process.stdout.write(`  ${dim("context summarized - fresh task boundary.", ctx.caps)}\n\n`);
      return "handled";

    case "policy":
      if (!arg) {
        await pickPolicy(ctx);
        return "handled";
      }
      if (!POLICY_MODES.includes(arg as (typeof POLICY_MODES)[number])) {
        process.stdout.write(
          `\n  ${fg("Unknown policy.", getTheme().error, ctx.caps)} ${dim(`Try: ${POLICY_MODES.join(", ")}`, ctx.caps)}\n\n`,
        );
        return "handled";
      }
      ctx.convo.setPolicyMode(arg as (typeof POLICY_MODES)[number]);
      process.stdout.write(`\n  ${dim("policy", ctx.caps)} ${fg(arg, sampleGradient(getTheme().accent, 0.3), ctx.caps)}\n\n`);
      return "handled";

    case "resume":
      await pickSession(ctx, "resume session");
      return "handled";

    case "rename": {
      const name = arg.replace(/\s+/g, " ").trim();
      if (!name) {
        process.stdout.write(`\n  ${dim("usage: /rename <name>", ctx.caps)}\n\n`);
        return "handled";
      }
      ctx.session.setName(name.length <= 54 ? name : `${name.slice(0, 51)}...`);
      ctx.session.markDirty();
      await ctx.session.persist();
      process.stdout.write(
        `\n  ${dim("renamed", ctx.caps)} ${fg(ctx.session.name, sampleGradient(getTheme().accent, 0.3), ctx.caps)}\n\n`,
      );
      return "handled";
    }

    case "rewind": {
      const turns = arg ? Number.parseInt(arg, 10) : 1;
      if (!Number.isFinite(turns) || turns < 1) {
        process.stdout.write(`\n  ${dim("usage: /rewind [turns]", ctx.caps)}\n\n`);
        return "handled";
      }
      const removed = ctx.convo.rewind(turns);
      if (removed === 0) {
        process.stdout.write(`\n  ${dim("nothing to rewind.", ctx.caps)}\n\n`);
        return "handled";
      }
      ctx.session.markDirty();
      await ctx.session.persist();
      process.stdout.write(`\n  ${dim(`rewound ${removed} turn${removed === 1 ? "" : "s"}.`, ctx.caps)}\n\n`);
      return "handled";
    }

    case "model":
    case "models":
      if (!arg) {
        await pickModel(ctx);
        return "handled";
      }
      ctx.client.setModel(arg);
      process.stdout.write(`\n  ${dim("model", ctx.caps)} ${fg(arg, sampleGradient(getTheme().accent, 0.3), ctx.caps)}\n\n`);
      return "handled";

    case "theme":
    case "themes":
      if (!arg) {
        await pickTheme(ctx);
        return "handled";
      }
      if (!THEMES[arg]) {
        process.stdout.write(
          `\n  ${fg("Unknown theme.", getTheme().error, ctx.caps)} ${dim(`Try: ${listThemes().join(", ")}`, ctx.caps)}\n\n`,
        );
        return "handled";
      }
      setTheme(arg);
      process.stdout.write(`\n  ${dim("theme", ctx.caps)} ${fg(arg, sampleGradient(getTheme().accent, 0.3), ctx.caps)}\n\n`);
      return "handled";

    case "save":
      process.stdout.write(`\n  ${dim("sessions auto-save - no /save needed.", ctx.caps)}\n\n`);
      return "handled";

    default:
      process.stdout.write(
        `\n  ${fg(`Unknown command /${cmd}`, getTheme().error, ctx.caps)} ${dim("- try /help", ctx.caps)}\n\n`,
      );
      return "unknown";
  }
}

export { SLASH_COMMANDS } from "./registry.js";
