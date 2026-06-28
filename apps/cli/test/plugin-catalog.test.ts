import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { formatPluginKey, inspectPluginHealth, parsePluginKey } from "../src/harness/plugin-catalog.js";
import { loadInstalledPlugins } from "../src/harness/claude-plugin-loader.js";

test("parsePluginKey splits name and marketplace", () => {
  assert.deepEqual(parsePluginKey("caveman@caveman"), { name: "caveman", marketplace: "caveman" });
  assert.deepEqual(parsePluginKey("fixture"), { name: "fixture", marketplace: "local" });
});

test("formatPluginKey builds install keys", () => {
  assert.equal(formatPluginKey("caveman", "caveman"), "caveman@caveman");
});

test("inspectPluginHealth reports skills for fixture plugin", async () => {
  const root = await pluginFixture();
  const plugins = await loadInstalledPlugins({ skipRegistry: true, pluginDirs: [join(root, "fixture")] });
  assert.equal(plugins.length, 1);

  const report = await inspectPluginHealth("fixture@test", plugins[0]!);
  assert.equal(report.status, "ok");
  assert.equal(report.skills, 1);
  assert.equal(report.commands, 0);
});

test("inspectPluginHealth fails for missing plugin", async () => {
  const report = await inspectPluginHealth("missing@nowhere");
  assert.equal(report.status, "fail");
  assert.ok(report.issues.length > 0);
});

async function pluginFixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "ish-catalog-test-"));
  const pluginRoot = join(root, "fixture");
  await mkdir(join(pluginRoot, ".claude-plugin"), { recursive: true });
  await mkdir(join(pluginRoot, "skills", "ship-it"), { recursive: true });
  await writeFile(
    join(pluginRoot, ".claude-plugin", "plugin.json"),
    JSON.stringify({ name: "fixture", description: "Fixture plugin" }),
  );
  await writeFile(
    join(pluginRoot, "skills", "ship-it", "SKILL.md"),
    "---\nname: ship-it\ndescription: Ship changes safely\n---\n\n# Ship It\n",
  );
  return root;
}
