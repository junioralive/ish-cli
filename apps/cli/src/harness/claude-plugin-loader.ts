import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dim, fg, getTheme, sampleGradient } from "agentish-ui";
import { basename, dirname, join, resolve } from "node:path";
import type { McpBridgeConfig, McpBridgeServerConfig } from "./plugins/mcp.js";
import {
  applyArguments,
  discoverComponents,
  isFile,
  readPluginMcpServers,
  replacePluginRoot,
  slug,
  stripFrontmatter,
  type LoadedPluginRecord,
  type PluginComponent,
  type PluginManifest,
} from "./plugin-utils.js";
import { setCavemanMode, type CavemanMode } from "./state.js";
import type { IshPlugin, IshSlashCommand } from "./types.js";

const INSTALLED_PATH = join(homedir(), ".claude", "plugins", "installed_plugins.json");
const SETTINGS_PATH = join(homedir(), ".claude", "settings.json");
const INDEX_PATH = join(homedir(), ".ish", "plugin-index.json");

interface InstalledPluginsFile {
  version?: number;
  plugins?: Record<string, InstalledPluginEntry[]>;
}

interface InstalledPluginEntry {
  scope?: string;
  installPath: string;
  version?: string;
}

interface ClaudeSettings {
  enabledPlugins?: Record<string, boolean>;
}

export interface PluginLoaderOptions {
  /** Extra plugin roots from --plugin-dir (dev/testing). */
  pluginDirs?: string[];
  /** Skip reading Claude install registry. */
  skipRegistry?: boolean;
}

/** Load enabled installed plugins from Claude Code's install registry. */
export async function loadInstalledPlugins(options: PluginLoaderOptions = {}): Promise<LoadedPluginRecord[]> {
  const records: LoadedPluginRecord[] = [];
  const seen = new Set<string>();

  if (!options.skipRegistry) {
    const installed = await readInstalledRegistry();
    const enabled = await readEnabledPlugins();
    for (const [key, entries] of Object.entries(installed)) {
      if (enabled[key] === false) continue;
      const entry = pickLatestInstall(entries);
      if (!entry?.installPath) continue;
      const root = resolve(entry.installPath);
      if (seen.has(root)) continue;
      seen.add(root);
      const record = await loadPluginFromRoot(root, pluginNameFromKey(key), marketplaceFromKey(key), entry.version);
      if (record) records.push(record);
    }
  }

  for (const dir of options.pluginDirs ?? []) {
    const root = resolve(dir);
    if (seen.has(root)) continue;
    seen.add(root);
    const record = await loadPluginFromRoot(root, basename(root), "local", undefined);
    if (record) records.push(record);
  }

  return records.sort((a, b) => a.name.localeCompare(b.name));
}

/** Build one ish plugin per installed plugin with Claude-style slash commands. */
export async function createPluginsFromInstalled(options: PluginLoaderOptions = {}): Promise<IshPlugin[]> {
  const installed = await loadInstalledPlugins(options);
  await writePluginIndex(installed);
  return installed.map((record) => toIshPlugin(record));
}

/** Collect MCP servers from installed plugins using plugin-scoped IDs. */
export async function collectPluginMcpConfig(options: PluginLoaderOptions = {}): Promise<McpBridgeConfig> {
  const installed = await loadInstalledPlugins(options);
  const servers: Record<string, McpBridgeServerConfig> = {};

  for (const plugin of installed) {
    for (const [serverName, raw] of Object.entries(await readPluginMcpServers(plugin.root, plugin.manifest))) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const spec = raw as Record<string, unknown>;
      if (typeof spec.command !== "string") continue;
      const id = `${slug(plugin.name)}/${slug(serverName)}`;
      servers[id] = {
        command: replacePluginRoot(spec.command, plugin.root),
        args: Array.isArray(spec.args)
          ? spec.args.map((arg) => replacePluginRoot(String(arg), plugin.root))
          : undefined,
        cwd: typeof spec.cwd === "string" ? replacePluginRoot(spec.cwd, plugin.root) : undefined,
        env: normalizeEnv(spec.env, plugin.root),
        timeoutMs: 3_000,
        policyAction: "run",
      };
    }
  }

  return { servers };
}

export async function readPluginIndex(): Promise<LoadedPluginRecord[]> {
  try {
    await access(INDEX_PATH);
    return JSON.parse(await readFile(INDEX_PATH, "utf8")) as LoadedPluginRecord[];
  } catch {
    return [];
  }
}

async function writePluginIndex(plugins: LoadedPluginRecord[]): Promise<void> {
  try {
    await mkdir(dirname(INDEX_PATH), { recursive: true });
    await writeFile(INDEX_PATH, JSON.stringify(plugins, null, 2));
  } catch {
    // Non-fatal cache write.
  }
}

async function readInstalledRegistry(): Promise<Record<string, InstalledPluginEntry[]>> {
  try {
    await access(INSTALLED_PATH);
    const data = JSON.parse(await readFile(INSTALLED_PATH, "utf8")) as InstalledPluginsFile;
    return data.plugins ?? {};
  } catch {
    return {};
  }
}

async function readEnabledPlugins(): Promise<Record<string, boolean>> {
  try {
    await access(SETTINGS_PATH);
    const data = JSON.parse(await readFile(SETTINGS_PATH, "utf8")) as ClaudeSettings;
    return data.enabledPlugins ?? {};
  } catch {
    return {};
  }
}

function pickLatestInstall(entries: InstalledPluginEntry[]): InstalledPluginEntry | undefined {
  if (entries.length === 0) return undefined;
  return entries[entries.length - 1];
}

function pluginNameFromKey(key: string): string {
  const at = key.indexOf("@");
  return at === -1 ? key : key.slice(0, at);
}

function marketplaceFromKey(key: string): string {
  const at = key.indexOf("@");
  return at === -1 ? "local" : key.slice(at + 1);
}

async function loadPluginFromRoot(
  root: string,
  name: string,
  marketplace: string,
  version?: string,
): Promise<LoadedPluginRecord | null> {
  const manifestPath = join(root, ".claude-plugin", "plugin.json");
  if (!(await isFile(manifestPath))) return null;
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as PluginManifest;
  const pluginName = manifest.name || name;
  const components = await discoverComponents(root, pluginName, manifest);
  return { name: pluginName, marketplace, root, manifest, components, version };
}

function toIshPlugin(record: LoadedPluginRecord): IshPlugin {
  const slashCommands = componentSlashCommands(record);
  return {
    id: `plugin/${record.name}`,
    name: record.name,
    version: record.version ?? record.manifest.version,
    description: record.manifest.description ?? `Plugin compatible install (${record.marketplace})`,
    systemPrompt: buildPluginPrompt(record),
    slashCommands,
  };
}

function componentSlashCommands(record: LoadedPluginRecord): IshSlashCommand[] {
  return record.components.map((component) => skillSlashCommand(record.name, component));
}

function skillSlashCommand(pluginName: string, component: PluginComponent): IshSlashCommand {
  const slashName = `${pluginName}:${component.name}`;
  const desc = component.description ?? `${component.kind} from ${pluginName}`;
  return {
    name: slashName,
    spec: { name: `/${slashName}`, desc },
    run: async (ctx, arg) => {
      const raw = await readFile(component.path, "utf8");
      const body = applyArguments(stripFrontmatter(raw), arg);
      if (pluginName === "caveman" && component.kind === "skill" && component.name === "caveman") {
        const mode = parseCavemanPluginArg(arg);
        await setCavemanMode(mode);
        if (mode === "off") {
          ctx.convo.clearPluginInstruction("caveman");
          process.stdout.write(`\n  ${dim("caveman mode off", ctx.caps)}\n\n`);
        } else {
          ctx.convo.injectPluginInstruction(`CAVEMAN MODE ACTIVE - level: ${mode}\n\n${body}`, "caveman");
          process.stdout.write(
            `\n  ${dim("caveman", ctx.caps)} ${fg(mode, sampleGradient(getTheme().accent, 0.3), ctx.caps)}\n\n`,
          );
        }
        return "handled";
      }
      ctx.convo.injectPluginInstruction(`[Plugin /${slashName}]\n${body}`);
      process.stdout.write(
        `\n  ${dim("activated", ctx.caps)} ${fg(`/${slashName}`, sampleGradient(getTheme().accent, 0.3), ctx.caps)}\n\n`,
      );
      return "handled";
    },
  };
}

function parseCavemanPluginArg(arg: string): CavemanMode {
  const value = arg.trim().toLowerCase();
  if (!value || value === "on") return "full";
  if (value === "wenyan-full") return "wenyan";
  if (
    value === "off" ||
    value === "lite" ||
    value === "full" ||
    value === "ultra" ||
    value === "wenyan-lite" ||
    value === "wenyan" ||
    value === "wenyan-ultra"
  ) {
    return value;
  }
  return "full";
}

function buildPluginPrompt(record: LoadedPluginRecord): string {
  if (record.components.length === 0) return "";
  const lines = [
    `Plugin "${record.name}" is available (compatible with Claude Code installs).`,
    "Invoke skills with slash commands like:",
  ];
  for (const component of record.components.slice(0, 20)) {
    lines.push(`- /${record.name}:${component.name} (${component.kind})`);
  }
  if (record.components.length > 20) {
    lines.push(`- ... ${record.components.length - 20} more via /plugins`);
  }
  return lines.join("\n");
}

function normalizeEnv(value: unknown, root: string): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value)) out[key] = replacePluginRoot(String(raw), root);
  return out;
}

/** Load plugins from a test fixture directory containing a plugin tree. */
export async function loadPluginsFromFixtureRoot(root: string): Promise<LoadedPluginRecord[]> {
  const fixtureRoot = join(root, "fixture");
  const direct = await loadPluginFromRoot(fixtureRoot, "fixture", "test", undefined);
  return direct ? [direct] : [];
}
