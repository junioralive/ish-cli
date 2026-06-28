import { access, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Prefer HOME env (tests) over cached os.homedir(). */
function userHome(): string {
  return process.env.HOME ?? process.env.USERPROFILE ?? homedir();
}

function claudePluginsDir(): string {
  return join(userHome(), ".claude", "plugins");
}

function installedPluginsPath(): string {
  return join(claudePluginsDir(), "installed_plugins.json");
}

function knownMarketplacesPath(): string {
  return join(claudePluginsDir(), "known_marketplaces.json");
}

function claudeSettingsPath(): string {
  return join(userHome(), ".claude", "settings.json");
}

function ishHome(): string {
  return join(userHome(), ".ish");
}

function ishMarketplacesPath(): string {
  return join(ishHome(), "marketplaces.json");
}

function ishMarketplaceClonesDir(): string {
  return join(ishHome(), "marketplaces");
}

function ishPluginSourcesDir(): string {
  return join(ishHome(), "plugin-sources");
}

interface InstalledPluginsFile {
  version: number;
  plugins: Record<string, InstalledEntry[]>;
}

interface InstalledEntry {
  scope: string;
  installPath: string;
  version: string;
  installedAt: string;
  lastUpdated: string;
}

interface KnownMarketplace {
  source?: { source: string; repo?: string; url?: string; path?: string };
  installLocation?: string;
  lastUpdated?: string;
}

interface KnownMarketplaces {
  [name: string]: KnownMarketplace;
}

type MarketplacePluginSource =
  | string
  | {
      source?: string;
      repo?: string;
      url?: string;
      path?: string;
      ref?: string;
      sha?: string;
    };

interface MarketplacePlugin {
  name: string;
  description?: string;
  source?: MarketplacePluginSource;
}

interface MarketplaceFile {
  name?: string;
  plugins?: MarketplacePlugin[];
}

export interface MarketplaceCatalogEntry {
  name: string;
  marketplace: string;
  description?: string;
  source?: MarketplacePluginSource;
  localPath?: string;
}

/** List installed plugin keys (name@marketplace). */
export async function listInstalledPluginKeys(): Promise<string[]> {
  try {
    await access(installedPluginsPath());
    const data = JSON.parse(await readFile(installedPluginsPath(), "utf8")) as InstalledPluginsFile;
    return Object.keys(data.plugins ?? {}).sort();
  } catch {
    return [];
  }
}

export async function listMarketplaces(): Promise<string[]> {
  const out = new Set<string>();
  for (const path of [knownMarketplacesPath(), ishMarketplacesPath()]) {
    const data = await readJson<KnownMarketplaces>(path, {});
    for (const key of Object.keys(data)) out.add(key);
  }
  return [...out].sort();
}

/** Register a local, GitHub, or Git URL marketplace. */
export async function addMarketplace(source: string): Promise<string> {
  const spec = source.trim();
  if (!spec) return "Marketplace source required.";

  const local = await tryLocalMarketplace(spec);
  if (local) return registerMarketplace(local.name, local.market);

  const git = parseGitSource(spec);
  if (!git) return `Marketplace path not found: ${source}`;

  const fallbackName = git.repo ? basename(git.repo) : basename(git.url, ".git");
  const target = join(ishMarketplaceClonesDir(), slug(fallbackName));
  await cloneOrRefresh(git.url, target);

  const manifest = await readMarketplaceFile(target);
  const name = manifest?.name || fallbackName;
  return registerMarketplace(name, {
    source: git.repo ? { source: "github", repo: git.repo } : { source: "git", url: git.url },
    installLocation: target,
    lastUpdated: new Date().toISOString(),
  });
}

/** Plugins available in registered marketplaces, including official marketplace.json entries. */
export async function listMarketplacePluginEntries(): Promise<MarketplaceCatalogEntry[]> {
  const marketplaces = await readAllMarketplaces();
  const installed = new Set(await listInstalledPluginKeys());
  const out: MarketplaceCatalogEntry[] = [];

  for (const [marketplace, market] of Object.entries(marketplaces)) {
    const root = market.installLocation ?? market.source?.path;
    if (!root) continue;
    const entries = await catalogEntriesFromRoot(root, marketplace);
    for (const entry of entries) {
      if (!installed.has(`${entry.name}@${entry.marketplace}`)) out.push(entry);
    }
  }

  return out.sort((a, b) => `${a.marketplace}/${a.name}`.localeCompare(`${b.marketplace}/${b.name}`));
}

/** Install a plugin from a registered marketplace into Claude-compatible cache. */
export async function installPlugin(name: string, marketplace: string): Promise<string> {
  const marketplaces = await readAllMarketplaces();
  const market = marketplaces[marketplace];
  if (!market?.installLocation && !market?.source?.path) {
    return `Unknown marketplace "${marketplace}". Add it with /plugin marketplace add <path-or-owner/repo>`;
  }

  const marketRoot = market.installLocation ?? market.source!.path!;
  const entry = (await catalogEntriesFromRoot(marketRoot, marketplace)).find((p) => p.name === name);
  if (!entry) return `Plugin "${name}" not found in marketplace "${marketplace}"`;

  const resolved = await resolvePluginSource(entry, marketRoot);
  if (!resolved.ok) return resolved.error;

  const cacheRoot = join(claudePluginsDir(), "cache", marketplace, name, resolved.version);
  await rm(cacheRoot, { recursive: true, force: true });
  await mkdir(dirname(cacheRoot), { recursive: true });
  await cp(resolved.path, cacheRoot, { recursive: true, force: true });

  const key = `${name}@${marketplace}`;
  const installed = await readJson<InstalledPluginsFile>(installedPluginsPath(), { version: 2, plugins: {} });
  const now = new Date().toISOString();
  installed.plugins[key] = [
    {
      scope: "user",
      installPath: cacheRoot,
      version: resolved.version,
      installedAt: now,
      lastUpdated: now,
    },
  ];
  await mkdir(claudePluginsDir(), { recursive: true });
  await writeFile(installedPluginsPath(), JSON.stringify(installed, null, 2));

  const settings = await readJson<{ enabledPlugins?: Record<string, boolean> }>(claudeSettingsPath(), {});
  settings.enabledPlugins ??= {};
  settings.enabledPlugins[key] = true;
  await mkdir(join(userHome(), ".claude"), { recursive: true });
  await writeFile(claudeSettingsPath(), JSON.stringify(settings, null, 2));

  return `Installed ${key}`;
}

/** Remove an installed plugin from Claude-compatible cache and settings. */
export async function uninstallPlugin(name: string, marketplace: string): Promise<string> {
  const key = `${name}@${marketplace}`;
  const installed = await readJson<InstalledPluginsFile>(installedPluginsPath(), { version: 2, plugins: {} });
  const entries = installed.plugins[key];
  if (!entries?.length) return `Plugin "${key}" is not installed.`;

  for (const entry of entries) {
    if (entry.installPath) await rm(entry.installPath, { recursive: true, force: true });
  }
  delete installed.plugins[key];
  await mkdir(claudePluginsDir(), { recursive: true });
  await writeFile(installedPluginsPath(), JSON.stringify(installed, null, 2));

  const settings = await readJson<{ enabledPlugins?: Record<string, boolean> }>(claudeSettingsPath(), {});
  if (settings.enabledPlugins?.[key] !== undefined) {
    delete settings.enabledPlugins[key];
    await mkdir(join(userHome(), ".claude"), { recursive: true });
    await writeFile(claudeSettingsPath(), JSON.stringify(settings, null, 2));
  }

  return `Removed ${key}`;
}

async function registerMarketplace(name: string, market: KnownMarketplace): Promise<string> {
  const marketplaces = await readJson<KnownMarketplaces>(ishMarketplacesPath(), {});
  marketplaces[name] = market;
  await mkdir(dirname(ishMarketplacesPath()), { recursive: true });
  await writeFile(ishMarketplacesPath(), JSON.stringify(marketplaces, null, 2));
  return `Added marketplace "${name}"`;
}

async function tryLocalMarketplace(source: string): Promise<{ name: string; market: KnownMarketplace } | null> {
  const resolved = resolve(source.replace(/^~/, homedir()));
  try {
    await access(resolved);
  } catch {
    return null;
  }
  const manifest = await readMarketplaceFile(resolved);
  return {
    name: manifest?.name || basename(resolved),
    market: {
      source: { source: "local", path: resolved },
      installLocation: resolved,
      lastUpdated: new Date().toISOString(),
    },
  };
}

function parseGitSource(source: string): { repo?: string; url: string } | null {
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(source)) {
    return { repo: source, url: `https://github.com/${source}.git` };
  }
  if (/^https?:\/\/.+\.git$/.test(source) || /^git@[^:]+:.+\.git$/.test(source)) {
    return { url: source };
  }
  return null;
}

async function readAllMarketplaces(): Promise<KnownMarketplaces> {
  return {
    ...(await readJson<KnownMarketplaces>(knownMarketplacesPath(), {})),
    ...(await readJson<KnownMarketplaces>(ishMarketplacesPath(), {})),
  };
}

async function catalogEntriesFromRoot(root: string, marketplace: string): Promise<MarketplaceCatalogEntry[]> {
  const manifest = await readMarketplaceFile(root);
  if (manifest?.plugins?.length) {
    return manifest.plugins
      .filter((plugin) => plugin.name)
      .map((plugin) => ({
        name: plugin.name,
        marketplace,
        description: plugin.description,
        source: plugin.source,
        localPath: localSourcePath(root, plugin.source),
      }));
  }

  const out: MarketplaceCatalogEntry[] = [];
  for (const path of [join(root, "plugins"), root]) {
    for (const dir of await safeDirs(path)) {
      const pluginRoot = join(path, dir);
      if (!(await exists(join(pluginRoot, ".claude-plugin", "plugin.json")))) continue;
      const pluginManifest = await readJson<{ name?: string; description?: string }>(
        join(pluginRoot, ".claude-plugin", "plugin.json"),
        {},
      );
      out.push({
        name: pluginManifest.name || dir,
        marketplace,
        description: pluginManifest.description,
        source: path === root ? `./${dir}` : `./plugins/${dir}`,
        localPath: pluginRoot,
      });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function resolvePluginSource(
  entry: MarketplaceCatalogEntry,
  marketplaceRoot: string,
): Promise<{ ok: true; path: string; version: string } | { ok: false; error: string }> {
  if (entry.localPath && (await exists(entry.localPath))) {
    return { ok: true, path: entry.localPath, version: "local" };
  }

  const source = entry.source;
  if (typeof source === "string") {
    const path = resolve(marketplaceRoot, source);
    if (await exists(path)) return { ok: true, path, version: "local" };
    return { ok: false, error: `Plugin source not found: ${source}` };
  }

  if (!source || typeof source !== "object") {
    return { ok: false, error: `Plugin "${entry.name}" has no install source` };
  }

  const git = source.repo
    ? `https://github.com/${source.repo}.git`
    : source.url && looksLikeGitUrl(source.url)
      ? source.url
      : null;
  if (!git) return { ok: false, error: `Unsupported plugin source for "${entry.name}"` };

  const version = source.sha ?? source.ref ?? "git";
  const cloneRoot = join(ishPluginSourcesDir(), entry.marketplace, entry.name, slug(version));
  await cloneOrRefresh(git, cloneRoot, source.ref);
  if (source.sha) await gitCheckout(cloneRoot, source.sha);
  const pluginRoot = source.path ? join(cloneRoot, source.path) : cloneRoot;
  if (!(await exists(join(pluginRoot, ".claude-plugin", "plugin.json")))) {
    return { ok: false, error: `Installed source is not a Claude plugin: ${entry.name}` };
  }
  return { ok: true, path: pluginRoot, version: slug(version) };
}

function localSourcePath(root: string, source: MarketplacePluginSource | undefined): string | undefined {
  if (typeof source === "string" && source.startsWith("./")) return resolve(root, source);
  if (source && typeof source === "object" && source.source === "local" && source.path) return resolve(root, source.path);
  return undefined;
}

async function readMarketplaceFile(root: string): Promise<MarketplaceFile | null> {
  for (const path of [join(root, ".claude-plugin", "marketplace.json"), join(root, "marketplace.json")]) {
    if (await exists(path)) return readJson<MarketplaceFile>(path, {});
  }
  return null;
}

async function cloneOrRefresh(url: string, target: string, ref?: string): Promise<void> {
  if (await exists(join(target, ".git"))) {
    await execFileAsync("git", ["-C", target, "fetch", "--depth", "1", "origin", ref ?? "HEAD"]);
    if (ref) await execFileAsync("git", ["-C", target, "checkout", "FETCH_HEAD"]);
    else await execFileAsync("git", ["-C", target, "pull", "--ff-only"]);
    return;
  }
  await rm(target, { recursive: true, force: true });
  await mkdir(dirname(target), { recursive: true });
  const args = ["clone", "--depth", "1"];
  if (ref) args.push("--branch", ref);
  args.push(url, target);
  await execFileAsync("git", args);
}

async function gitCheckout(root: string, ref: string): Promise<void> {
  await execFileAsync("git", ["-C", root, "fetch", "--depth", "1", "origin", ref]).catch(() => undefined);
  await execFileAsync("git", ["-C", root, "checkout", ref]);
}

function looksLikeGitUrl(url: string): boolean {
  return /^https?:\/\/.+/.test(url) || /^git@[^:]+:.+/.test(url);
}

async function safeDirs(path: string): Promise<string[]> {
  try {
    const { readdir } = await import("node:fs/promises");
    const entries = await readdir(path, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    await access(path);
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9_.-]+/g, "_").replace(/^_+|_+$/g, "") || "source";
}
