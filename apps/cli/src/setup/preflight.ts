import type { Capabilities } from "agentish-ui";
import { dim, fg, getTheme } from "agentish-ui";
import { NPM_PACKAGE } from "../config/defaults.js";
import { checkToolReadiness } from "../tools/binaries.js";

export interface PreflightOptions {
  caps: Capabilities;
  /** Only print when something is missing. */
  quiet?: boolean;
}

/** Verify bundled tools on startup. Warns if search or shell tools are unavailable. */
export async function runPreflight(opts: PreflightOptions): Promise<boolean> {
  const { caps, quiet = false } = opts;
  const tools = await checkToolReadiness();
  const issues: string[] = [];

  if (!tools.ripgrep.ok && !tools.grep.ok) {
    issues.push(`search is unavailable (reinstall: npm install -g ${NPM_PACKAGE})`);
  }
  if (!tools.bash.ok) {
    issues.push("bash is missing (run_command and verification need it)");
  }

  if (issues.length === 0) {
    if (!quiet) {
      const src = tools.ripgrep.source === "bundled" ? "bundled ripgrep" : "system ripgrep";
      process.stdout.write(`  ${dim(`${src} ready`, caps)}\n`);
    }
    return true;
  }

  process.stdout.write(`\n  ${fg("Missing tools", getTheme().warn, caps)}\n`);
  for (const issue of issues) {
    process.stdout.write(`  ${dim("\u2022", caps)} ${issue}\n`);
  }
  if (!tools.git.ok) {
    process.stdout.write(`  ${dim("\u2022", caps)} git not found (project index will be limited)\n`);
  }
  process.stdout.write("\n");
  return false;
}
