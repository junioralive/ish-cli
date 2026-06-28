import type { PluginRegistry } from "./registry.js";
import type { HarnessBootstrapOptions } from "./bootstrap.js";

let active: PluginRegistry | null = null;
let initPromise: Promise<PluginRegistry> | null = null;

export function setHarness(registry: PluginRegistry): void {
  active = registry;
  initPromise = null;
}

export function getHarness(): PluginRegistry {
  if (!active) throw new Error("ish harness not initialized");
  return active;
}

export function tryGetHarness(): PluginRegistry | null {
  return active;
}

/** Lazy bootstrap for agent paths. */
export async function ensureHarness(options: HarnessBootstrapOptions = {}): Promise<PluginRegistry> {
  if (active) return active;
  if (!initPromise) {
    initPromise = import("./bootstrap.js").then((m) => m.createDefaultHarness(options).then((registry) => {
      active = registry;
      return registry;
    }));
  }
  return initPromise;
}

export function resetHarness(): void {
  active = null;
  initPromise = null;
}
