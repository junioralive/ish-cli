import { readdir, readFile, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";

export type ComponentKind = "skill" | "command" | "agent";

export interface PluginManifest {
  name?: string;
  version?: string;
  description?: string;
  skills?: string | string[];
  commands?: string | string[];
  agents?: string | string[];
  mcpServers?: string | Record<string, unknown>;
}

export interface PluginComponent {
  kind: ComponentKind;
  plugin: string;
  name: string;
  path: string;
  description?: string;
}

export interface LoadedPluginRecord {
  name: string;
  marketplace: string;
  root: string;
  manifest: PluginManifest;
  components: PluginComponent[];
  version?: string;
}

export function parseFrontmatter(content: string): Record<string, unknown> {
  if (!content.startsWith("---\n")) return {};
  const end = content.indexOf("\n---", 4);
  if (end === -1) return {};
  const yaml = content.slice(4, end);
  const out: Record<string, unknown> = {};
  for (const line of yaml.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      out[match[1]] = match[2].replace(/^["']|["']$/g, "");
    }
  }
  return out;
}

export function stripFrontmatter(content: string): string {
  if (!content.startsWith("---\n")) return content;
  const end = content.indexOf("\n---", 4);
  if (end === -1) return content;
  return content.slice(end + 4).trimStart();
}

export function applyArguments(body: string, args: string): string {
  return body.replaceAll("$ARGUMENTS", args);
}

export async function discoverComponents(
  root: string,
  plugin: string,
  manifest: PluginManifest,
): Promise<PluginComponent[]> {
  const components: PluginComponent[] = [];
  for (const dir of await componentDirs(root, "skills", manifest.skills)) {
    components.push(...(await discoverSkills(dir, plugin)));
  }
  for (const dir of await componentDirs(root, "commands", manifest.commands)) {
    components.push(...(await discoverFlatMarkdown(dir, plugin, "command")));
  }
  for (const dir of await componentDirs(root, "agents", manifest.agents)) {
    components.push(...(await discoverFlatMarkdown(dir, plugin, "agent")));
  }
  return uniqueComponents(components);
}

async function componentDirs(
  root: string,
  defaultDir: string,
  configured: string | string[] | undefined,
): Promise<string[]> {
  const values = configured === undefined ? [`./${defaultDir}`] : Array.isArray(configured) ? configured : [configured];
  const dirs: string[] = [];
  for (const value of values) {
    if (!value.startsWith("./") || value.includes("../")) continue;
    const path = resolve(root, value);
    if (await isDirectory(path)) dirs.push(path);
    else if (path.endsWith(".md") && (await isFile(path))) dirs.push(path);
  }
  return dirs;
}

async function discoverSkills(path: string, plugin: string): Promise<PluginComponent[]> {
  if (await isFile(path)) return [];
  const entries = await safeReaddir(path);
  const out: PluginComponent[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillPath = join(path, entry.name, "SKILL.md");
    if (!(await isFile(skillPath))) continue;
    const meta = parseFrontmatter(await readFile(skillPath, "utf8"));
    out.push({
      kind: "skill",
      plugin,
      name: String(meta.name ?? entry.name),
      path: skillPath,
      description: stringMeta(meta.description),
    });
  }
  return out;
}

async function discoverFlatMarkdown(path: string, plugin: string, kind: ComponentKind): Promise<PluginComponent[]> {
  const files = await markdownFiles(path);
  const out: PluginComponent[] = [];
  for (const file of files) {
    const meta = parseFrontmatter(await readFile(file, "utf8"));
    out.push({
      kind,
      plugin,
      name: String(meta.name ?? basename(file, ".md")),
      path: file,
      description: stringMeta(meta.description),
    });
  }
  return out;
}

async function markdownFiles(path: string): Promise<string[]> {
  if (await isFile(path)) return path.endsWith(".md") ? [path] : [];
  const entries = await safeReaddir(path);
  return entries.filter((e) => e.isFile() && e.name.endsWith(".md")).map((e) => join(path, e.name));
}

export async function readPluginMcpServers(
  root: string,
  manifest: PluginManifest,
): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const defaultPath = join(root, ".mcp.json");
  if (await isFile(defaultPath)) {
    Object.assign(out, await normalizeMcpConfigFile(defaultPath));
  }
  const manifestConfig = manifest.mcpServers;
  if (typeof manifestConfig === "string" && manifestConfig.startsWith("./") && !manifestConfig.includes("../")) {
    Object.assign(out, await normalizeMcpConfigFile(resolve(root, manifestConfig)));
  } else if (manifestConfig && typeof manifestConfig === "object") {
    Object.assign(out, normalizeMcpObject(manifestConfig as Record<string, unknown>));
  }
  return out;
}

async function normalizeMcpConfigFile(path: string): Promise<Record<string, unknown>> {
  if (!(await isFile(path))) return {};
  return normalizeMcpObject(JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>);
}

function normalizeMcpObject(config: Record<string, unknown>): Record<string, unknown> {
  const nested = config.mcpServers ?? config.servers;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) return nested as Record<string, unknown>;
  return config;
}

function uniqueComponents(components: PluginComponent[]): PluginComponent[] {
  const seen = new Set<string>();
  return components.filter((component) => {
    const key = `${component.kind}:${component.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function safeReaddir(path: string) {
  try {
    return await readdir(path, { withFileTypes: true });
  } catch {
    return [];
  }
}

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

export async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

export function stringMeta(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function slug(value: string): string {
  const out = value.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  return out || "plugin";
}

export function replacePluginRoot(value: string, root: string): string {
  return value.replaceAll("${CLAUDE_PLUGIN_ROOT}", root);
}
