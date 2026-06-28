export interface ParsedArgs {
  command: string | null;
  rest: string[];
  apiKey?: string;
  model?: string;
  theme?: string;
  noPlugins?: boolean;
  pluginDirs?: string[];
}

export function parseArgs(argv: string[]): ParsedArgs {
  const rest: string[] = [];
  let apiKey: string | undefined;
  let model: string | undefined;
  let theme: string | undefined;
  let noPlugins = false;
  const pluginDirs: string[] = [];
  let command: string | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--api-key") {
      apiKey = argv[++i];
    } else if (arg === "--model") {
      model = argv[++i];
    } else if (arg === "--theme") {
      theme = argv[++i];
    } else if (arg === "--no-plugins") {
      noPlugins = true;
    } else if (arg === "--plugin-dir") {
      const dir = argv[++i];
      if (dir) pluginDirs.push(dir);
    } else if (command === null && !arg.startsWith("-")) {
      command = arg;
    } else {
      rest.push(arg);
    }
  }
  return { command, rest, apiKey, model, theme, noPlugins, pluginDirs };
}

export const KNOWN_COMMANDS = new Set([
  "setup",
  "login",
  "logout",
  "update",
  "doctor",
  "models",
  "themes",
  "demo:motion",
  "help",
  "version",
]);

export const LIGHT_COMMANDS = new Set(["help", "version", "themes", "logout", "update", "doctor"]);

export function needsHarness(args: ParsedArgs): boolean {
  if (args.noPlugins) return false;
  if (!args.command) return true;
  if (!KNOWN_COMMANDS.has(args.command)) return true;
  return !LIGHT_COMMANDS.has(args.command);
}

export function harnessOptions(args: ParsedArgs) {
  return {
    plugins: !args.noPlugins,
    mcp: !args.noPlugins,
    pluginDirs: args.pluginDirs,
  };
}
