import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { uninstallPlugin } from "../src/harness/plugin-install.js";

test("uninstallPlugin removes registry entry and cache", async () => {
  const home = await mkdtemp(join(tmpdir(), "ish-uninstall-test-"));
  const prevHome = process.env.HOME;
  process.env.HOME = home;

  try {
    const claudePlugins = join(home, ".claude", "plugins");
    const cacheRoot = join(claudePlugins, "cache", "test-market", "fixture", "1.0.0");
    await mkdir(join(cacheRoot, ".claude-plugin"), { recursive: true });
    await writeFile(join(cacheRoot, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "fixture" }));

    const key = "fixture@test-market";
    await mkdir(claudePlugins, { recursive: true });
    await writeFile(
      join(claudePlugins, "installed_plugins.json"),
      JSON.stringify({
        version: 2,
        plugins: {
          [key]: [
            {
              scope: "user",
              installPath: cacheRoot,
              version: "1.0.0",
              installedAt: new Date().toISOString(),
              lastUpdated: new Date().toISOString(),
            },
          ],
        },
      }),
    );
    await mkdir(join(home, ".claude"), { recursive: true });
    await writeFile(
      join(home, ".claude", "settings.json"),
      JSON.stringify({ enabledPlugins: { [key]: true } }),
    );

    const result = await uninstallPlugin("fixture", "test-market");
    assert.equal(result, "Removed fixture@test-market");

    const installed = JSON.parse(await readFile(join(claudePlugins, "installed_plugins.json"), "utf8")) as {
      plugins: Record<string, unknown>;
    };
    assert.equal(installed.plugins[key], undefined);

    const settings = JSON.parse(await readFile(join(home, ".claude", "settings.json"), "utf8")) as {
      enabledPlugins?: Record<string, boolean>;
    };
    assert.equal(settings.enabledPlugins?.[key], undefined);

    await assert.rejects(() => access(cacheRoot));
  } finally {
    process.env.HOME = prevHome;
  }
});

test("uninstallPlugin reports missing plugin", async () => {
  const home = await mkdtemp(join(tmpdir(), "ish-uninstall-test-"));
  const prevHome = process.env.HOME;
  process.env.HOME = home;

  try {
    await mkdir(join(home, ".claude", "plugins"), { recursive: true });
    await writeFile(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: {} }));

    const result = await uninstallPlugin("missing", "nowhere");
    assert.match(result, /not installed/);
  } finally {
    process.env.HOME = prevHome;
  }
});
