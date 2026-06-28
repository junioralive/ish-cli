import { applyThemeFromEnv, bold, compactTitle, dim, fg, getTheme, gradientText, listThemes, sampleGradient, setTheme, THEMES, type Capabilities } from "agentish-ui";
import { DEFAULTS, VERSION } from "../config/defaults.js";
import type { ParsedArgs } from "./args.js";

export function applyTheme(args: ParsedArgs): void {
  applyThemeFromEnv();
  if (args.theme) setTheme(args.theme);
}

export function printHelp(caps: Capabilities): void {
  const title = compactTitle(caps);
  process.stdout.write(
    `\n  ${title} ${dim(`v${VERSION}`, caps)}\n` +
      `  ${dim("your terminal coding agent \u2014 because why not?", caps)}\n\n` +
      `  ${bold("Usage", caps)}\n` +
      `    ish                  ${dim("start an interactive session", caps)}\n` +
      `    ish "<prompt>"       ${dim("run a single prompt and exit", caps)}\n` +
      `    ish update           ${dim("check for updates (npm update -g agentish)", caps)}\n` +
      `    ish doctor           ${dim("check install, tools, API key, plugins, and MCP", caps)}\n` +
      `    ish logout           ${dim("remove your stored API key", caps)}\n` +
      `    ish models           ${dim("list available models", caps)}\n` +
      `    ish themes           ${dim("preview color themes", caps)}\n` +
      `    ish demo:motion      ${dim("preview the ish animations", caps)}\n\n` +
      `  ${bold("Options", caps)}\n` +
      `    --api-key <key>      ${dim("use a key for this run", caps)}\n` +
      `    --model <id>         ${dim(`model to use (default ${DEFAULTS.model})`, caps)}\n` +
      `    --theme <name>       ${dim(`color theme: ${listThemes().join(", ")}`, caps)}\n` +
      `    --no-plugins         ${dim("skip loading bundled and user plugins", caps)}\n` +
      `    --plugin-dir <path>  ${dim("load plugins from an extra directory", caps)}\n\n` +
      `  ${dim("In session: /plan toggles plan mode, /shortcuts lists keys, /help lists slash commands.", caps)}\n\n` +
      `  ${dim("First run prompts for your API key automatically (or set ISH_API_KEY).", caps)}\n\n`,
  );
}

export function runThemes(caps: Capabilities): void {
  const bar = (caps.unicode ? "\u2588" : "#").repeat(22);
  process.stdout.write(`\n  ${bold(gradientText("themes", caps), caps)}\n\n`);
  for (const name of listThemes()) {
    const theme = THEMES[name]!;
    const active = name === getTheme().name;
    const marker = active
      ? fg(caps.unicode ? "\u2756" : "*", sampleGradient(theme.accent, 0.3), caps)
      : " ";
    const sample = gradientText(bar, caps, theme.accent);
    const label = active ? bold(name, caps) : name;
    process.stdout.write(`  ${marker} ${sample}  ${label}\n`);
  }
  process.stdout.write(
    `\n  ${dim("use:", caps)} ish --theme <name>   ${dim("or", caps)} ISH_THEME=<name> ish\n\n`,
  );
}
