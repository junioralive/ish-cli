import { access, constants } from "node:fs/promises";
import { join } from "node:path";
import type { Capabilities } from "agentish-ui";
import { bold, dim, fg, getTheme, gradientText, sampleGradient } from "agentish-ui";
import { resolveApiKey } from "../config/credentials.js";
import { DEFAULTS, ISH_DIR, NPM_PACKAGE, VERSION } from "../config/defaults.js";
import { listInstalledPluginKeys } from "../harness/plugin-install.js";
import { inspectAllPluginHealth } from "../harness/plugin-catalog.js";
import { loadMcpBridgeConfig } from "../harness/plugins/mcp.js";
import { IshClient } from "../provider/client.js";
import { checkToolReadiness } from "../tools/binaries.js";
import { fetchLatestVersion, isNewerVersion, updateCommand } from "./update.js";

const MIN_NODE = [22, 19, 0] as const;

export type DoctorStatus = "ok" | "warn" | "fail";

export interface DoctorCheck {
  name: string;
  status: DoctorStatus;
  detail: string;
  hint?: string;
}

function parseNodeVersion(raw: string): [number, number, number] {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(raw.trim());
  if (!match) return [0, 0, 0];
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function nodeMeetsMinimum(version: string): boolean {
  const [major, minor, patch] = parseNodeVersion(version);
  const [minMajor, minMinor, minPatch] = MIN_NODE;
  if (major !== minMajor) return major > minMajor;
  if (minor !== minMinor) return minor > minMinor;
  return patch >= minPatch;
}

function maskKey(key: string): string {
  if (key.length <= 12) return "ish_live_…";
  return `${key.slice(0, 12)}…${key.slice(-4)}`;
}

async function canWriteDir(path: string): Promise<boolean> {
  try {
    await access(path, constants.W_OK);
    return true;
  } catch {
    try {
      await access(join(path, ".."), constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }
}

/** Collect environment checks without mutating user config. */
export async function collectDoctorChecks(): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];

  const nodeOk = nodeMeetsMinimum(process.version);
  checks.push({
    name: "node",
    status: nodeOk ? "ok" : "fail",
    detail: nodeOk
      ? `${process.version} (meets >=${MIN_NODE.join(".")})`
      : `${process.version} (need >=${MIN_NODE.join(".")})`,
    hint: nodeOk ? undefined : "Upgrade Node.js, then reinstall agentish.",
  });

  checks.push({
    name: "ish",
    status: "ok",
    detail: `v${VERSION} installed`,
  });

  const key = resolveApiKey();
  checks.push({
    name: "api key",
    status: key ? "ok" : "fail",
    detail: key ? `${maskKey(key)} configured` : "missing (set ISH_API_KEY or run ish)",
    hint: key ? undefined : "Get a key at ish.chat, then run ish once to save it.",
  });

  const tools = await checkToolReadiness();
  if (tools.ripgrep.ok) {
    checks.push({
      name: "search",
      status: "ok",
      detail: tools.ripgrep.source === "bundled" ? "bundled ripgrep ready" : `system ripgrep (${tools.ripgrep.path})`,
    });
  } else if (tools.grep.ok) {
    checks.push({
      name: "search",
      status: "warn",
      detail: "ripgrep missing, grep fallback available",
      hint: `Reinstall for bundled search: npm install -g ${NPM_PACKAGE}`,
    });
  } else {
    checks.push({
      name: "search",
      status: "fail",
      detail: "no search tool available",
      hint: `Reinstall: npm install -g ${NPM_PACKAGE}`,
    });
  }

  checks.push({
    name: "shell",
    status: tools.bash.ok ? "ok" : "fail",
    detail: tools.bash.ok ? `bash (${tools.bash.path})` : "bash not found",
    hint: tools.bash.ok ? undefined : "Install bash to use run_command and verification.",
  });

  checks.push({
    name: "git",
    status: tools.git.ok ? "ok" : "warn",
    detail: tools.git.ok ? `git (${tools.git.path})` : "not found (project index will be limited)",
  });

  const homeWritable = await canWriteDir(ISH_DIR);
  checks.push({
    name: "config dir",
    status: homeWritable ? "ok" : "fail",
    detail: homeWritable ? `${ISH_DIR} writable` : `${ISH_DIR} not writable`,
    hint: homeWritable ? undefined : "Fix permissions on ~/.ish so ish can save sessions and keys.",
  });

  const pluginKeys = await listInstalledPluginKeys();
  if (pluginKeys.length === 0) {
    checks.push({
      name: "plugins",
      status: "ok",
      detail: "none installed (Claude Code registry empty)",
      hint: "Install plugins in Claude Code or use /plugin browse in ish.",
    });
  } else {
    const health = await inspectAllPluginHealth();
    const fails = health.filter((h) => h.status === "fail").length;
    const warns = health.filter((h) => h.status === "warn").length;
    checks.push({
      name: "plugins",
      status: fails > 0 ? "fail" : warns > 0 ? "warn" : "ok",
      detail:
        fails > 0
          ? `${pluginKeys.length} installed, ${fails} unhealthy`
          : warns > 0
            ? `${pluginKeys.length} installed, ${warns} warning${warns === 1 ? "" : "s"}`
            : `${pluginKeys.length} installed, all healthy`,
      hint: fails > 0 || warns > 0 ? "Run /plugin health in ish for details." : undefined,
    });
  }

  const mcpConfig = await loadMcpBridgeConfig();
  const mcpCount = Object.keys(mcpConfig?.servers ?? {}).length;
  checks.push({
    name: "mcp",
    status: mcpCount > 0 ? "ok" : "warn",
    detail: mcpCount > 0 ? `${mcpCount} server${mcpCount === 1 ? "" : "s"} in ~/.ish/mcp.json` : "no MCP servers configured",
    hint: mcpCount > 0 ? undefined : "Add servers to ~/.ish/mcp.json or enable plugin MCP servers.",
  });

  const latest = await fetchLatestVersion(3000);
  if (!latest) {
    checks.push({
      name: "npm update",
      status: "warn",
      detail: "could not reach npm registry",
      hint: updateCommand(),
    });
  } else if (isNewerVersion(latest, VERSION)) {
    checks.push({
      name: "npm update",
      status: "warn",
      detail: `v${latest} available (installed v${VERSION})`,
      hint: updateCommand(),
    });
  } else {
    checks.push({
      name: "npm update",
      status: "ok",
      detail: `latest on npm (v${VERSION})`,
    });
  }

  if (key) {
    try {
      const client = new IshClient({ apiKey: key, model: DEFAULTS.model });
      await client.listModels();
      checks.push({
        name: "api",
        status: "ok",
        detail: `reachable (${DEFAULTS.baseUrl})`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      checks.push({
        name: "api",
        status: "fail",
        detail: msg,
        hint: "Check ISH_API_KEY and network access to api.ish.chat.",
      });
    }
  }

  return checks;
}

function statusIcon(status: DoctorStatus, caps: Capabilities): string {
  if (status === "ok") return fg(caps.unicode ? "✓" : "+", sampleGradient(getTheme().accent, 0.35), caps);
  if (status === "warn") return fg(caps.unicode ? "!" : "!", getTheme().warn, caps);
  return fg(caps.unicode ? "✗" : "x", getTheme().error, caps);
}

function statusLabel(status: DoctorStatus, caps: Capabilities): string {
  if (status === "ok") return dim("ok", caps);
  if (status === "warn") return fg("warn", getTheme().warn, caps);
  return fg("fail", getTheme().error, caps);
}

/** Print a health report and return false if any check failed. */
export async function runDoctor(caps: Capabilities): Promise<boolean> {
  process.stdout.write(`\n  ${bold(gradientText("doctor", caps), caps)}\n\n`);

  const checks = await collectDoctorChecks();
  const nameW = Math.max(...checks.map((c) => c.name.length));

  for (const check of checks) {
    const pad = " ".repeat(Math.max(0, nameW - check.name.length));
    process.stdout.write(
      `  ${statusIcon(check.status, caps)} ${check.name}${pad}  ${statusLabel(check.status, caps)}  ${dim(check.detail, caps)}\n`,
    );
    if (check.hint) {
      process.stdout.write(`     ${dim("→", caps)} ${dim(check.hint, caps)}\n`);
    }
  }

  const fails = checks.filter((c) => c.status === "fail").length;
  const warns = checks.filter((c) => c.status === "warn").length;

  process.stdout.write("\n");
  if (fails > 0) {
    process.stdout.write(
      `  ${fg(`${fails} issue${fails === 1 ? "" : "s"} need attention`, getTheme().error, caps)}\n\n`,
    );
    return false;
  }
  if (warns > 0) {
    process.stdout.write(`  ${dim(`${warns} warning${warns === 1 ? "" : "s"} - ish can still run`, caps)}\n\n`);
    return true;
  }
  process.stdout.write(`  ${dim("all checks passed", caps)}\n\n`);
  return true;
}
