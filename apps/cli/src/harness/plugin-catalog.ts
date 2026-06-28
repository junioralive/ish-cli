import { access, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import {
  discoverComponents,
  isDirectory,
  isFile,
  readPluginMcpServers,
  safeReaddir,
  type LoadedPluginRecord,
  type PluginManifest,
} from "./plugin-utils.js";
import { loadInstalledPlugins } from "./claude-plugin-loader.js";
import {
  listInstalledPluginKeys,
  listMarketplacePluginEntries,
  listMarketplaces,
  type MarketplaceCatalogEntry,
} from "./plugin-install.js";

const CLAUDE_PLUGINS = join(homedir(), ".claude", "plugins");
const MARKETPLACES_PATH = join(CLAUDE_PLUGINS, "known_marketplaces.json");
const ISH_MARKETPLACES_PATH = join(homedir(), ".ish", "marketplaces.json");
const SETTINGS_PATH = join(homedir(), ".claude", "settings.json");

export interface CatalogEntry {
  name: string;
  marketplace: string;
  description?: string;
  path?: string;
  source?: MarketplaceCatalogEntry["source"];
}

export interface McpPermissionSummary {
  id: string;
  command: string;
  args?: string[];
  envKeys: string[];
  policy: string;
}

export interface PluginHealthReport {
  key: string;
  name: string;
  marketplace: string;
  enabled: boolean;
  status: "ok" | "warn" | "fail";
  skills: number;
  commands: number;
  agents: number;
  mcpServers: number;
  mcp: McpPermissionSummary[];
  issues: string[];
}

interface KnownMarketplaces {
  [name: string]: {
    source?: { source?: string; repo?: string; path?: string };
    installLocation?: string;
  };
}

async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    await access(path);
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

async function marketplaceRoots(): Promise<Array<{ name: string; root: string }>> {
  const merged = {
    ...(await readJson<KnownMarketplaces>(MARKETPLACES_PATH, {})),
    ...(await readJson<KnownMarketplaces>(ISH_MARKETPLACES_PATH, {})),
  };
  const out: Array<{ name: string; root: string }> = [];
  for (const [name, market] of Object.entries(merged)) {
    const root = market.installLocation ?? market.source?.path;
    if (!root) continue;
    try {
      await access(root);
      out.push({ name, root: resolve(root) });
    } catch {
      // skip missing marketplace roots
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function readManifest(path: string): Promise<PluginManifest | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as PluginManifest;
  } catch {
    return null;
  }
}

async function catalogFromRoot(root: string, marketplace: string): Promise<CatalogEntry[]> {
  const entries: CatalogEntry[] = [];
  const pluginsDir = join(root, "plugins");
  const candidates: string[] = [];

  if (await isDirectory(pluginsDir)) {
    for (const entry of await safeReaddir(pluginsDir)) {
      if (entry.isDirectory()) candidates.push(join(pluginsDir, entry.name));
    }
  }

  for (const entry of await safeReaddir(root)) {
    if (!entry.isDirectory()) continue;
    const path = join(root, entry.name);
    if (path === pluginsDir) continue;
    if (await isFile(join(path, ".claude-plugin", "plugin.json"))) candidates.push(path);
  }

  for (const path of candidates) {
    const manifestPath = join(path, ".claude-plugin", "plugin.json");
    if (!(await isFile(manifestPath))) continue;
    const manifest = await readManifest(manifestPath);
    if (!manifest) continue;
    entries.push({
      name: manifest.name ?? basename(path),
      marketplace,
      description: manifest.description,
      path,
    });
  }

  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

/** Plugins available in registered marketplaces (not yet installed). */
export async function listCatalogEntries(): Promise<CatalogEntry[]> {
  return (await listMarketplacePluginEntries()).map((entry) => ({
    name: entry.name,
    marketplace: entry.marketplace,
    description: entry.description,
    path: entry.localPath,
    source: entry.source,
  }));
}

/** All marketplace names with plugin counts. */
export async function summarizeMarketplaces(): Promise<Array<{ name: string; plugins: number }>> {
  const counts = new Map<string, number>();
  for (const entry of await listMarketplacePluginEntries()) {
    counts.set(entry.marketplace, (counts.get(entry.marketplace) ?? 0) + 1);
  }
  for (const name of await listMarketplaces()) {
    if (!counts.has(name)) counts.set(name, 0);
  }
  return [...counts.entries()]
    .map(([name, plugins]) => ({ name, plugins }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function readEnabledPlugins(): Promise<Record<string, boolean>> {
  return (await readJson<{ enabledPlugins?: Record<string, boolean> }>(SETTINGS_PATH, {})).enabledPlugins ?? {};
}

function pluginKey(name: string, marketplace: string): string {
  return `${name}@${marketplace}`;
}

function parseKey(key: string): { name: string; marketplace: string } {
  const at = key.indexOf("@");
  return at === -1 ? { name: key, marketplace: "local" } : { name: key.slice(0, at), marketplace: key.slice(at + 1) };
}

function summarizeMcp(record: LoadedPluginRecord, servers: Record<string, unknown>): McpPermissionSummary[] {
  return Object.entries(servers).map(([name, raw]) => {
    const spec = raw as Record<string, unknown>;
    const command = typeof spec.command === "string" ? spec.command : "(unknown)";
    const args = Array.isArray(spec.args) ? spec.args.map(String) : undefined;
    const env =
      spec.env && typeof spec.env === "object" && !Array.isArray(spec.env)
        ? Object.keys(spec.env as Record<string, unknown>)
        : [];
    const id = `${record.name}/${name}`.toLowerCase().replace(/[^a-z0-9_/]+/g, "_");
    return { id, command, args, envKeys: env, policy: "run (tools execute automatically)" };
  });
}

/** Detailed health report for one installed plugin key. */
export async function inspectPluginHealth(key: string, record?: LoadedPluginRecord | null): Promise<PluginHealthReport> {
  const { name, marketplace } = parseKey(key);
  const enabledMap = await readEnabledPlugins();
  const enabled = enabledMap[key] !== false;
  const issues: string[] = [];
  let status: PluginHealthReport["status"] = "ok";

  const loaded =
    record ??
    (await loadInstalledPlugins()).find((p) => p.name === name && p.marketplace === marketplace) ??
    null;

  if (!loaded) {
    return {
      key,
      name,
      marketplace,
      enabled,
      status: "fail",
      skills: 0,
      commands: 0,
      agents: 0,
      mcpServers: 0,
      mcp: [],
      issues: ["plugin files missing or invalid manifest"],
    };
  }

  if (!(await isFile(join(loaded.root, ".claude-plugin", "plugin.json")))) {
    issues.push("missing .claude-plugin/plugin.json");
    status = "fail";
  }

  const skills = loaded.components.filter((c) => c.kind === "skill").length;
  const commands = loaded.components.filter((c) => c.kind === "command").length;
  const agents = loaded.components.filter((c) => c.kind === "agent").length;

  if (skills + commands + agents === 0) {
    issues.push("no skills, commands, or agents discovered");
    status = status === "fail" ? "fail" : "warn";
  }

  const mcpRaw = await readPluginMcpServers(loaded.root, loaded.manifest);
  const mcp = summarizeMcp(loaded, mcpRaw);

  if (!enabled) {
    issues.push("disabled in Claude settings (enabledPlugins)");
    status = status === "fail" ? "fail" : "warn";
  }

  return {
    key,
    name: loaded.name,
    marketplace: loaded.marketplace,
    enabled,
    status,
    skills,
    commands,
    agents,
    mcpServers: mcp.length,
    mcp,
    issues,
  };
}

/** Health reports for all installed plugins. */
export async function inspectAllPluginHealth(): Promise<PluginHealthReport[]> {
  const installed = await loadInstalledPlugins();
  const keys = await listInstalledPluginKeys();
  const byKey = new Map(installed.map((p) => [pluginKey(p.name, p.marketplace), p]));
  const reports: PluginHealthReport[] = [];
  for (const key of keys) {
    reports.push(await inspectPluginHealth(key, byKey.get(key)));
  }
  return reports;
}

/** Load a catalog entry's manifest and components for /plugin info. */
export async function describeCatalogEntry(entry: CatalogEntry): Promise<{
  manifest: PluginManifest;
  components: LoadedPluginRecord["components"];
  mcp: McpPermissionSummary[];
} | null> {
  if (!entry.path) return null;
  const manifestPath = join(entry.path, ".claude-plugin", "plugin.json");
  if (!(await isFile(manifestPath))) return null;
  const manifest = await readManifest(manifestPath);
  if (!manifest) return null;
  const components = await discoverComponents(entry.path, entry.name, manifest);
  const mcpRaw = await readPluginMcpServers(entry.path, manifest);
  const stub: LoadedPluginRecord = {
    name: entry.name,
    marketplace: entry.marketplace,
    root: entry.path,
    manifest,
    components,
  };
  return { manifest, components, mcp: summarizeMcp(stub, mcpRaw) };
}

export { parseKey as parsePluginKey, pluginKey as formatPluginKey };
