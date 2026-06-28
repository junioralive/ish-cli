import { spawn } from "node:child_process";
import type { Capabilities } from "agentish-ui";
import { dim, fg, getTheme, sampleGradient } from "agentish-ui";
import { NPM_PACKAGE, VERSION } from "../config/defaults.js";

const REGISTRY_URL = `https://registry.npmjs.org/${NPM_PACKAGE}/latest`;

export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function isNewerVersion(latest: string, current: string): boolean {
  return compareVersions(latest, current) > 0;
}

export async function fetchLatestVersion(timeoutMs = 3000): Promise<string | null> {
  try {
    const res = await fetch(REGISTRY_URL, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const data = (await res.json()) as { version?: string };
    return data.version?.trim() || null;
  } catch {
    return null;
  }
}

export function updateCommand(): string {
  return `npm update -g ${NPM_PACKAGE}`;
}

/** Print update instructions, optionally run npm update. */
export async function runUpdate(caps: Capabilities, run = false): Promise<void> {
  process.stdout.write(`\n  ${dim("checking npm for updates\u2026", caps)}\n`);

  const latest = await fetchLatestVersion();
  if (!latest) {
    process.stdout.write(
      `\n  ${dim(`current: v${VERSION}`, caps)}\n` +
        `  ${dim("could not reach npm registry - try:", caps)} ${updateCommand()}\n\n`,
    );
    return;
  }

  if (!isNewerVersion(latest, VERSION)) {
    process.stdout.write(`\n  ${dim(`you're on the latest version (v${VERSION}).`, caps)}\n\n`);
    return;
  }

  process.stdout.write(
    `\n  ${fg(`update available: v${latest}`, sampleGradient(getTheme().accent, 0.3), caps)}\n` +
      `  ${dim(`installed: v${VERSION}`, caps)}\n\n` +
      `  ${dim("run", caps)} ${updateCommand()}\n\n`,
  );

  if (!run) return;

  const code = await runNpmUpdate();
  if (code === 0) {
    process.stdout.write(`  ${dim("update complete - restart ish to use the new version.", caps)}\n\n`);
  } else {
    process.stdout.write(`  ${dim("update failed - run the command above manually.", caps)}\n\n`);
    process.exitCode = 1;
  }
}

function runNpmUpdate(): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn("npm", ["update", "-g", NPM_PACKAGE], { stdio: "inherit" });
    child.on("error", () => resolve(1));
    child.on("close", (code) => resolve(code ?? 1));
  });
}

/** Non-blocking startup hint when a newer npm version exists. */
export async function printUpdateHintIfNeeded(caps: Capabilities): Promise<void> {
  const latest = await fetchLatestVersion(2500);
  if (!latest || !isNewerVersion(latest, VERSION)) return;
  process.stdout.write(
    `  ${dim(`update available (v${latest}) - run`, caps)} ${dim(updateCommand(), caps)}\n`,
  );
}
