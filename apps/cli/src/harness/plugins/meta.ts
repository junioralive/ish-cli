import type { PluginRegistry } from "../registry.js";
import { runPluginsPicker } from "./plugin-manager.js";
import type { IshPlugin } from "../types.js";

/** Meta commands for inspecting the harness itself. */
export function metaPlugin(_registry: PluginRegistry): IshPlugin {
  return {
    id: "ish/meta",
    name: "Harness meta",
    version: "0.1.0",
    description: "Inspect loaded plugins and harness state",
    slashCommands: [
      {
        name: "plugins",
        spec: { name: "/plugins", desc: "List installed plugins and skills" },
        run: async (ctx) => {
          await runPluginsPicker(ctx);
          return "handled";
        },
      },
    ],
  };
}
