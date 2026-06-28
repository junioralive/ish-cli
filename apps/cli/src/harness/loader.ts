import { access, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PluginRegistry } from "./registry.js";
import type { IshPlugin } from "./types.js";

const CONFIG_PATH = join(homedir(), ".ish", "plugins.json");

interface PluginManifest {
  /** Absolute or home-relative paths to ESM modules that default-export an IshPlugin. */
  paths?: string[];
}

/** Load user plugins from ~/.ish/plugins.json when present. Failures are non-fatal. */
export async function loadUserPlugins(registry: PluginRegistry): Promise<string[]> {
  const loaded: string[] = [];
  try {
    await access(CONFIG_PATH);
  } catch {
    return loaded;
  }

  let manifest: PluginManifest;
  try {
    manifest = JSON.parse(await readFile(CONFIG_PATH, "utf8")) as PluginManifest;
  } catch {
    return loaded;
  }

  for (const rawPath of manifest.paths ?? []) {
    const path = rawPath.startsWith("~") ? join(homedir(), rawPath.slice(1)) : rawPath;
    try {
      const mod = (await import(path)) as { default?: IshPlugin; plugin?: IshPlugin };
      const plugin = mod.default ?? mod.plugin;
      if (!plugin?.id) continue;
      registry.register(plugin);
      loaded.push(plugin.id);
    } catch {
      // Skip broken plugins - harness keeps running with builtins.
    }
  }

  return loaded;
}
