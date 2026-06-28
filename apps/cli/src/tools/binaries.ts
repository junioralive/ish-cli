import { access } from "node:fs/promises";
import { rgPath } from "@vscode/ripgrep";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Bundled ripgrep shipped with ish - always preferred over a system install. */
export function bundledRipgrepPath(): string {
  return rgPath;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function which(name: string): Promise<string | null> {
  try {
    const cmd = process.platform === "win32" ? "where" : "which";
    const { stdout } = await execFileAsync(cmd, [name]);
    const line = stdout.trim().split(/\r?\n/)[0];
    return line || null;
  } catch {
    return null;
  }
}

export interface ToolReadiness {
  ripgrep: { ok: boolean; path?: string; source?: "bundled" | "system" };
  grep: { ok: boolean; path?: string };
  bash: { ok: boolean; path?: string };
  git: { ok: boolean; path?: string };
}

/** Check external tools ish relies on. Ripgrep is bundled; others are optional fallbacks. */
export async function checkToolReadiness(): Promise<ToolReadiness> {
  const bundled = bundledRipgrepPath();
  const bundledOk = await pathExists(bundled);

  let ripgrep: ToolReadiness["ripgrep"] = { ok: false };
  if (bundledOk) {
    ripgrep = { ok: true, path: bundled, source: "bundled" };
  } else {
    const systemRg = await which("rg");
    if (systemRg) ripgrep = { ok: true, path: systemRg, source: "system" };
  }

  const grepPath = await which("grep");
  const bashPath = process.platform === "win32" ? await which("bash") : await which("bash");
  const gitPath = await which("git");

  return {
    ripgrep,
    grep: { ok: Boolean(grepPath), path: grepPath ?? undefined },
    bash: { ok: Boolean(bashPath), path: bashPath ?? undefined },
    git: { ok: Boolean(gitPath), path: gitPath ?? undefined },
  };
}

/** Best ripgrep binary to execute: bundled first, then system `rg`. */
export async function resolveRipgrepPath(): Promise<string | null> {
  const readiness = await checkToolReadiness();
  return readiness.ripgrep.path ?? null;
}
