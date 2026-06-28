import { bold, dim, fg, getTheme, gradientText, sampleGradient, type Capabilities } from "agentish-ui";
import { loadInstalledPlugins } from "./claude-plugin-loader.js";

function truncate(text: string, max: number): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  if (oneLine.length <= max) return oneLine;
  return `${oneLine.slice(0, max - 1)}…`;
}

/** Max plugins shown in static (non-interactive) overview. */
export const PLUGINS_LIST_VISIBLE = 3;

/** Compact installed-plugins view for non-interactive contexts (pipes, CI). */
export async function printInstalledPluginsOverview(caps: Capabilities): Promise<void> {
  const installed = await loadInstalledPlugins();

  process.stdout.write(`\n  ${bold(gradientText("plugins", caps), caps)}\n\n`);

  if (installed.length === 0) {
    process.stdout.write(`  ${dim("no plugins installed", caps)}\n`);
    process.stdout.write(`  ${dim("try /plugin browse or /plugin install", caps)}\n\n`);
    return;
  }

  const shown = installed.slice(0, PLUGINS_LIST_VISIBLE);
  for (const p of shown) {
    writePluginSummaryLine(caps, p);
  }

  const hidden = installed.length - shown.length;
  if (hidden > 0) {
    process.stdout.write(`  ${dim(`… ${hidden} more — run /plugins to browse`, caps)}\n\n`);
  }

  const hints = installed.map((p) => `/${p.name.slice(0, 3)}`).join(", ");
  process.stdout.write(
    `  ${dim(`type ${hints} to filter · /plugin info · /plugin uninstall · /plugin health`, caps)}\n\n`,
  );
}

function writePluginSummaryLine(
  caps: Capabilities,
  p: Awaited<ReturnType<typeof loadInstalledPlugins>>[number],
): void {
  const skills = p.components.filter((c) => c.kind === "skill");
  const commands = p.components.filter((c) => c.kind === "command");
  const parts = [`${skills.length} skill${skills.length === 1 ? "" : "s"}`];
  if (commands.length > 0) parts.push(`${commands.length} cmd${commands.length === 1 ? "" : "s"}`);

  process.stdout.write(
    `  ${fg(p.name, sampleGradient(getTheme().accent, 0.25), caps)}` +
      ` ${dim(`@${p.marketplace}`, caps)}` +
      `  ${dim(parts.join(" · "), caps)}\n`,
  );

  if (p.manifest.description) {
    process.stdout.write(`  ${dim(truncate(p.manifest.description, 72), caps)}\n`);
  }

  if (skills.length > 0) {
    const skillLabels = skills.slice(0, 4).map((c) => `/${p.name}:${c.name}`);
    const extra = skills.length > 4 ? `  ${dim(`+${skills.length - 4}`, caps)}` : "";
    process.stdout.write(`  ${dim(skillLabels.join("  "), caps)}${extra}\n`);
  }

  process.stdout.write("\n");
}

/** Build picker rows for installed plugins (shared by /plugins and uninstall). */
export function installedPluginPickItems(
  installed: Awaited<ReturnType<typeof loadInstalledPlugins>>,
  caps: Capabilities,
): Array<{ label: string; value: string; hint?: string }> {
  return installed.map((p) => {
    const skills = p.components.filter((c) => c.kind === "skill");
    const commands = p.components.filter((c) => c.kind === "command");
    const parts = [`${skills.length} skill${skills.length === 1 ? "" : "s"}`];
    if (commands.length > 0) parts.push(`${commands.length} cmd${commands.length === 1 ? "" : "s"}`);
    const desc = p.manifest.description ? truncate(p.manifest.description, 40) : undefined;
    const hint = desc ? `${parts.join(" · ")} — ${desc}` : parts.join(" · ");
    return {
      label: `${p.name} @${p.marketplace}`,
      value: `${p.name}@${p.marketplace}`,
      hint: dim(hint, caps),
    };
  });
}

export function printPluginActionsHelp(caps: Capabilities): void {
  process.stdout.write(`\n  ${bold(gradientText("plugin", caps), caps)} ${dim("actions", caps)}\n\n`);
  process.stdout.write(`  ${fg("/plugins", sampleGradient(getTheme().accent, 0.2), caps)}  ${dim("what you have installed", caps)}\n`);
  process.stdout.write(`  ${fg("/plugin browse", sampleGradient(getTheme().accent, 0.2), caps)}  ${dim("pick from a marketplace", caps)}\n`);
  process.stdout.write(`  ${fg("/plugin install", sampleGradient(getTheme().accent, 0.2), caps)}  ${dim("install name@marketplace", caps)}\n`);
  process.stdout.write(`  ${fg("/plugin uninstall", sampleGradient(getTheme().accent, 0.2), caps)}  ${dim("remove name@marketplace", caps)}\n`);
  process.stdout.write(`  ${fg("/plugin info", sampleGradient(getTheme().accent, 0.2), caps)}  ${dim("full details + MCP permissions", caps)}\n`);
  process.stdout.write(`  ${fg("/plugin health", sampleGradient(getTheme().accent, 0.2), caps)}  ${dim("check for load issues", caps)}\n`);
  process.stdout.write(`  ${fg("/reload-plugins", sampleGradient(getTheme().accent, 0.2), caps)}  ${dim("reload after install", caps)}\n\n`);
}
