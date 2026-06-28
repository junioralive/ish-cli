import { bold, dim, fg, getTheme, gradientText, pickFromList, sampleGradient } from "agentish-ui";
import { reloadHarness } from "../bootstrap.js";
import {
  describeCatalogEntry,
  formatPluginKey,
  inspectAllPluginHealth,
  inspectPluginHealth,
  listCatalogEntries,
  parsePluginKey,
  summarizeMarketplaces,
} from "../plugin-catalog.js";
import { loadInstalledPlugins } from "../claude-plugin-loader.js";
import { printInstalledPluginsOverview, printPluginActionsHelp, installedPluginPickItems, PLUGINS_LIST_VISIBLE } from "../plugin-display.js";
import { addMarketplace, installPlugin, uninstallPlugin } from "../plugin-install.js";
import { withSpinner } from "../../cli/spinner.js";
import type { IshPlugin } from "../types.js";
import type { SlashContext } from "../types.js";

/** Slash commands for plugin install and reload. */
export function pluginManagerPlugin(): IshPlugin {
  return {
    id: "ish/plugin-manager",
    name: "Plugin manager",
    version: "0.2.0",
    description: "Install and reload Claude-compatible plugins",
    slashCommands: [
      {
        name: "reload-plugins",
        aliases: ["reload"],
        spec: { name: "/reload-plugins", desc: "Reload installed plugins" },
        run: async (ctx) => {
          await reloadHarness();
          process.stdout.write(`\n  ${dim("plugins reloaded.", ctx.caps)}\n\n`);
          return "handled";
        },
      },
      {
        name: "plugin",
        spec: { name: "/plugin", arg: "<subcommand>", desc: "Plugin actions (browse, install, info, health)" },
        run: async (ctx, arg) => handlePluginCommand(ctx, arg),
      },
    ],
  };
}

async function handlePluginCommand(ctx: SlashContext, arg: string): Promise<"handled"> {
  const { caps } = ctx;
  const parts = arg.trim().split(/\s+/);
  const sub = parts[0]?.toLowerCase();
  const rest = parts.slice(1).join(" ").trim();

  if (!sub) {
    printPluginActionsHelp(caps);
    return "handled";
  }

  if (sub === "list") {
    await runPluginsPicker(ctx);
    return "handled";
  }

  if (sub === "browse" || sub === "search") {
    await browsePlugins(ctx);
    return "handled";
  }

  if (sub === "install") {
    if (!rest) {
      await browsePlugins(ctx, { install: true });
      return "handled";
    }
    const match = /^([^@\s]+)(?:@(\S+))?$/.exec(rest);
    if (!match?.[1]) {
      process.stdout.write(`\n  ${dim("usage: /plugin install name@marketplace", caps)}\n\n`);
      return "handled";
    }
    await runInstall(ctx, match[1], match[2] ?? "local");
    return "handled";
  }

  if (sub === "uninstall" || sub === "remove") {
    if (!rest) {
      await pickUninstall(ctx);
      return "handled";
    }
    const match = /^([^@\s]+)(?:@(\S+))?$/.exec(rest);
    if (!match?.[1]) {
      process.stdout.write(`\n  ${dim("usage: /plugin uninstall name@marketplace", caps)}\n\n`);
      return "handled";
    }
    await runUninstall(ctx, match[1], match[2] ?? "local");
    return "handled";
  }

  if (sub === "info") {
    if (!rest) {
      process.stdout.write(`\n  ${dim("usage: /plugin info name@marketplace", caps)}\n\n`);
      return "handled";
    }
    await printPluginInfo(caps, rest);
    return "handled";
  }

  if (sub === "health") {
    await printPluginHealth(caps, rest || undefined);
    return "handled";
  }

  if (sub === "marketplace" && parts[1]?.toLowerCase() === "add") {
    const source = parts.slice(2).join(" ").trim();
    if (!source) {
      process.stdout.write(`\n  ${dim("usage: /plugin marketplace add <path|owner/repo|git-url>", caps)}\n\n`);
      return "handled";
    }
    const result = await withSpinner(ctx.caps, `adding marketplace ${source}`, () => addMarketplace(source));
    const ok = result.startsWith("Added");
    process.stdout.write(
      `\n  ${ok ? fg(result, sampleGradient(getTheme().accent, 0.3), caps) : dim(result, caps)}\n\n`,
    );
    return "handled";
  }

  if (sub === "marketplace" && parts[1]?.toLowerCase() === "list") {
    const markets = await summarizeMarketplaces();
    process.stdout.write(`\n  ${bold(gradientText("marketplaces", caps), caps)}\n\n`);
    if (markets.length === 0) {
      process.stdout.write(`  ${dim("(none - add with /plugin marketplace add <path|owner/repo>)", caps)}\n\n`);
      return "handled";
    }
    for (const m of markets) {
      process.stdout.write(
        `  ${fg(m.name, sampleGradient(getTheme().accent, 0.25), caps)}  ${dim(`${m.plugins} plugin${m.plugins === 1 ? "" : "s"}`, caps)}\n`,
      );
    }
    process.stdout.write("\n");
    return "handled";
  }

  printPluginActionsHelp(caps);
  return "handled";
}

/** Scrollable /plugins picker — shows 3 at a time, enter opens details. */
export async function runPluginsPicker(ctx: SlashContext): Promise<void> {
  const { caps } = ctx;
  const installed = await loadInstalledPlugins();

  if (installed.length === 0) {
    process.stdout.write(`\n  ${bold(gradientText("plugins", caps), caps)}\n\n`);
    process.stdout.write(`  ${dim("no plugins installed", caps)}\n`);
    process.stdout.write(`  ${dim("try /plugin browse or /plugin install", caps)}\n\n`);
    return;
  }

  if (!caps.tty) {
    await printInstalledPluginsOverview(caps);
    return;
  }

  const chosen = await pickFromList({
    caps,
    title: "plugins",
    status: `${installed.length} installed`,
    visible: PLUGINS_LIST_VISIBLE,
    items: installedPluginPickItems(installed, caps),
  });

  if (!chosen) {
    process.stdout.write(`\n  ${dim("cancelled.", caps)}\n\n`);
    return;
  }

  await printPluginInfo(caps, chosen);
}

async function browsePlugins(ctx: SlashContext, opts: { install?: boolean } = {}): Promise<void> {
  const { caps } = opts.install ? ctx : { caps: ctx.caps };
  const catalog = await listCatalogEntries();
  if (catalog.length === 0) {
    process.stdout.write(
      `\n  ${dim("(no plugins available - add one with /plugin marketplace add <path|owner/repo>)", caps)}\n\n`,
    );
    return;
  }

  const chosen = await pickFromList({
    caps,
    title: opts.install ? "install plugin" : "browse plugins",
    status: `${catalog.length} available`,
    visible: PLUGINS_LIST_VISIBLE,
    items: catalog.map((entry) => ({
      label: formatPluginKey(entry.name, entry.marketplace),
      value: formatPluginKey(entry.name, entry.marketplace),
      hint: entry.description ? dim(entry.description.slice(0, 48), caps) : undefined,
    })),
  });

  if (!chosen) {
    process.stdout.write(`\n  ${dim("cancelled.", caps)}\n\n`);
    return;
  }

  if (opts.install) {
    const { name, marketplace } = parsePluginKey(chosen);
    await runInstall(ctx, name, marketplace);
    return;
  }

  await printPluginInfo(caps, chosen);
}

async function runInstall(ctx: SlashContext, name: string, marketplace: string): Promise<void> {
  const result = await withSpinner(ctx.caps, `installing ${name}`, () => installPlugin(name, marketplace));
  process.stdout.write(`\n  ${dim(result, ctx.caps)}\n`);
  if (result.startsWith("Installed")) {
    await reloadHarness();
    process.stdout.write(`  ${dim("plugins reloaded.", ctx.caps)}\n`);
    const key = formatPluginKey(name, marketplace);
    const health = await inspectPluginHealth(key);
    if (health.skills > 0) {
      process.stdout.write(`  ${dim(`${health.skills} skill${health.skills === 1 ? "" : "s"} ready - type /${name}: to filter`, ctx.caps)}\n`);
    }
  }
  process.stdout.write("\n");
}

async function pickUninstall(ctx: SlashContext): Promise<void> {
  const { caps } = ctx;
  const installed = await loadInstalledPlugins();
  if (installed.length === 0) {
    process.stdout.write(`\n  ${dim("no plugins installed.", caps)}\n\n`);
    return;
  }

  const chosen = await pickFromList({
    caps,
    title: "uninstall plugin",
    status: `${installed.length} installed`,
    visible: PLUGINS_LIST_VISIBLE,
    items: installedPluginPickItems(installed, caps),
  });

  if (!chosen) {
    process.stdout.write(`\n  ${dim("cancelled.", caps)}\n\n`);
    return;
  }

  const { name, marketplace } = parsePluginKey(chosen);
  await runUninstall(ctx, name, marketplace);
}

async function runUninstall(ctx: SlashContext, name: string, marketplace: string): Promise<void> {
  const result = await withSpinner(ctx.caps, `removing ${name}`, () => uninstallPlugin(name, marketplace));
  const ok = result.startsWith("Removed");
  process.stdout.write(
    `\n  ${ok ? fg(result, sampleGradient(getTheme().accent, 0.3), ctx.caps) : dim(result, ctx.caps)}\n`,
  );
  if (ok) {
    await reloadHarness();
    process.stdout.write(`  ${dim("plugins reloaded.", ctx.caps)}\n`);
  }
  process.stdout.write("\n");
}

async function printPluginInfo(caps: Parameters<typeof dim>[1], keyArg: string): Promise<void> {
  const normalized = keyArg.includes("@") ? keyArg : `${keyArg}@local`;
  const { name, marketplace } = parsePluginKey(normalized);
  const key = formatPluginKey(name, marketplace);

  const installed = (await loadInstalledPlugins()).find((p) => p.name === name && p.marketplace === marketplace);
  if (installed) {
    await printInstalledInfo(caps, key, installed);
    return;
  }

  const catalog = await listCatalogEntries();
  const entry = catalog.find((e) => e.name === name && e.marketplace === marketplace);
  if (!entry) {
    process.stdout.write(`\n  ${fg("Plugin not found.", getTheme().error, caps)} ${dim(key, caps)}\n\n`);
    return;
  }

  const details = await describeCatalogEntry(entry);
  if (!details) {
    process.stdout.write(`\n  ${bold(gradientText(key, caps), caps)}\n`);
    if (entry.description) process.stdout.write(`  ${dim(entry.description, caps)}\n`);
    process.stdout.write(`  ${dim(`marketplace: ${marketplace}`, caps)}\n\n`);
    process.stdout.write(`  ${dim("install: /plugin install " + key, caps)}\n\n`);
    return;
  }

  process.stdout.write(`\n  ${bold(gradientText(key, caps), caps)}\n`);
  if (details.manifest.description) process.stdout.write(`  ${dim(details.manifest.description, caps)}\n`);
  process.stdout.write(`  ${dim(`marketplace: ${marketplace}`, caps)}\n\n`);
  printComponents(caps, details.components);
  printMcpPermissions(caps, details.mcp);
  process.stdout.write(`  ${dim("install: /plugin install " + key, caps)}\n\n`);
}

async function printInstalledInfo(
  caps: Parameters<typeof dim>[1],
  key: string,
  record: Awaited<ReturnType<typeof loadInstalledPlugins>>[number],
): Promise<void> {
  const health = await inspectPluginHealth(key, record);
  process.stdout.write(`\n  ${bold(gradientText(key, caps), caps)}\n`);
  if (record.manifest.description) process.stdout.write(`  ${dim(record.manifest.description, caps)}\n`);
  process.stdout.write(
    `  ${dim(`v${record.version ?? record.manifest.version ?? "?"} · ${health.enabled ? "enabled" : "disabled"}`, caps)}\n\n`,
  );
  printComponents(caps, record.components);
  printMcpPermissions(caps, health.mcp);
  if (health.issues.length > 0) {
    process.stdout.write(`  ${fg("issues", getTheme().warn, caps)}\n`);
    for (const issue of health.issues) process.stdout.write(`    ${dim("•", caps)} ${issue}\n`);
    process.stdout.write("\n");
  }
  process.stdout.write(`  ${dim("uninstall: /plugin uninstall " + key, caps)}\n\n`);
}

function printComponents(caps: Parameters<typeof dim>[1], components: Awaited<ReturnType<typeof loadInstalledPlugins>>[number]["components"]): void {
  const groups: Array<{ kind: string; items: typeof components }> = [
    { kind: "skills", items: components.filter((c) => c.kind === "skill") },
    { kind: "commands", items: components.filter((c) => c.kind === "command") },
    { kind: "agents", items: components.filter((c) => c.kind === "agent") },
  ];

  for (const group of groups) {
    if (group.items.length === 0) continue;
    process.stdout.write(`  ${dim(group.kind, caps)}\n`);
    for (const item of group.items) {
      const slash = `/${item.plugin}:${item.name}`;
      process.stdout.write(`    ${fg(slash, sampleGradient(getTheme().accent, 0.2), caps)}`);
      if (item.description) process.stdout.write(`  ${dim(item.description, caps)}`);
      process.stdout.write("\n");
    }
    process.stdout.write("\n");
  }
}

function printMcpPermissions(caps: Parameters<typeof dim>[1], mcp: Awaited<ReturnType<typeof inspectPluginHealth>>["mcp"]): void {
  if (mcp.length === 0) return;
  process.stdout.write(`  ${dim("mcp servers", caps)}\n`);
  for (const server of mcp) {
    process.stdout.write(`    ${fg(server.id, sampleGradient(getTheme().accent, 0.25), caps)}\n`);
    process.stdout.write(`      ${dim("command", caps)} ${server.command}`);
    if (server.args?.length) process.stdout.write(` ${dim(server.args.join(" "), caps)}`);
    process.stdout.write("\n");
    if (server.envKeys.length > 0) {
      process.stdout.write(`      ${dim("env", caps)} ${server.envKeys.join(", ")}\n`);
    }
    process.stdout.write(`      ${dim("policy", caps)} ${dim(server.policy, caps)}\n`);
  }
  process.stdout.write("\n");
}

async function printPluginHealth(caps: Parameters<typeof dim>[1], keyArg?: string): Promise<void> {
  process.stdout.write(`\n  ${bold(gradientText("plugin health", caps), caps)}\n\n`);

  if (keyArg) {
    const normalized = keyArg.includes("@") ? keyArg : `${keyArg}@local`;
    const report = await inspectPluginHealth(normalized);
    printHealthLine(caps, report);
    process.stdout.write("\n");
    return;
  }

  const reports = await inspectAllPluginHealth();
  if (reports.length === 0) {
    process.stdout.write(`  ${dim("(no plugins installed)", caps)}\n\n`);
    return;
  }

  for (const report of reports) printHealthLine(caps, report);
  const fails = reports.filter((r) => r.status === "fail").length;
  const warns = reports.filter((r) => r.status === "warn").length;
  if (fails > 0) {
    process.stdout.write(`\n  ${fg(`${fails} plugin${fails === 1 ? "" : "s"} need attention`, getTheme().error, caps)}\n\n`);
  } else if (warns > 0) {
    process.stdout.write(`\n  ${dim(`${warns} warning${warns === 1 ? "" : "s"}`, caps)}\n\n`);
  } else {
    process.stdout.write(`\n  ${dim("all plugins healthy", caps)}\n\n`);
  }
}

function printHealthLine(caps: Parameters<typeof dim>[1], report: Awaited<ReturnType<typeof inspectPluginHealth>>): void {
  const icon =
    report.status === "ok"
      ? fg(caps.unicode ? "✓" : "+", sampleGradient(getTheme().accent, 0.35), caps)
      : report.status === "warn"
        ? fg("!", getTheme().warn, caps)
        : fg("x", getTheme().error, caps);
  const summary = `${report.skills}s ${report.commands}c ${report.mcpServers}mcp`;
  process.stdout.write(
    `  ${icon} ${fg(report.key, sampleGradient(getTheme().accent, 0.25), caps)}  ${dim(summary, caps)}\n`,
  );
  for (const issue of report.issues) {
    process.stdout.write(`     ${dim("→", caps)} ${issue}\n`);
  }
}
