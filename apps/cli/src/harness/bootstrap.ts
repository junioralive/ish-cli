import { PluginRegistry } from "./registry.js";
import { loadUserPlugins } from "./loader.js";
import { createPluginsFromInstalled, collectPluginMcpConfig, type PluginLoaderOptions } from "./claude-plugin-loader.js";
import { builtinToolsPlugin } from "./plugins/builtin-tools.js";
import { cavemanPlugin } from "./plugins/caveman.js";
import { planPlugin } from "./plugins/plan.js";
import { metaPlugin } from "./plugins/meta.js";
import { pluginManagerPlugin } from "./plugins/plugin-manager.js";
import {
  attachLazyMcpBridge,
  getMcpBridge,
  loadMcpBridgeConfig,
  mergeMcpBridgeConfigs,
  type LazyMcpBridge,
} from "./plugins/mcp.js";
import { setHarness, resetHarness } from "./global.js";

export interface HarnessBootstrapOptions {
  builtinTools?: boolean;
  meta?: boolean;
  plugins?: boolean;
  mcp?: boolean;
  userPlugins?: boolean;
  pluginDirs?: string[];
  skipRegistry?: boolean;
}

let bootstrapOptions: HarnessBootstrapOptions = {};
let mcpBridge: LazyMcpBridge | null = null;

export function getBootstrapOptions(): HarnessBootstrapOptions {
  return bootstrapOptions;
}

/** Create the default ish harness with built-in plugins and optional user plugins. */
export async function createDefaultHarness(options: HarnessBootstrapOptions = {}): Promise<PluginRegistry> {
  bootstrapOptions = options;
  const registry = new PluginRegistry();

  if (options.builtinTools !== false) registry.register(builtinToolsPlugin());
  if (options.meta !== false) registry.register(metaPlugin(registry));
  if (options.plugins !== false) {
    registry.register(cavemanPlugin());
    registry.register(planPlugin());
    registry.register(pluginManagerPlugin());
    const loaderOpts: PluginLoaderOptions = {
      pluginDirs: options.pluginDirs,
      skipRegistry: options.skipRegistry,
    };
    for (const plugin of await createPluginsFromInstalled(loaderOpts)) {
      registry.register(plugin);
    }
  }

  if (options.mcp !== false) {
    const mcpConfig = mergeMcpBridgeConfigs(
      await loadMcpBridgeConfig(),
      options.plugins === false ? null : await collectPluginMcpConfig({
        pluginDirs: options.pluginDirs,
        skipRegistry: options.skipRegistry,
      }),
    );
    mcpBridge = attachLazyMcpBridge(registry, mcpConfig);
  }

  if (options.userPlugins !== false) await loadUserPlugins(registry);
  return registry;
}

export async function reloadHarness(options?: HarnessBootstrapOptions): Promise<PluginRegistry> {
  getMcpBridge()?.reload().catch(() => {});
  mcpBridge = null;
  resetHarness();
  const registry = await createDefaultHarness({ ...bootstrapOptions, ...options });
  setHarness(registry);
  return registry;
}
