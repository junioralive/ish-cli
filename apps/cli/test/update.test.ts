import assert from "node:assert/strict";
import test from "node:test";
import { compareVersions, isNewerVersion, updateCommand } from "../src/setup/update.js";

test("compareVersions orders semver parts", () => {
  assert.ok(compareVersions("0.2.0", "0.1.0") > 0);
  assert.ok(compareVersions("0.1.0", "0.2.0") < 0);
  assert.equal(compareVersions("0.1.0", "0.1.0"), 0);
});

test("isNewerVersion detects newer releases", () => {
  assert.equal(isNewerVersion("0.2.0", "0.1.0"), true);
  assert.equal(isNewerVersion("0.1.0", "0.1.0"), false);
  assert.equal(isNewerVersion("0.1.0", "0.2.0"), false);
});

test("updateCommand uses agentish package name", () => {
  assert.equal(updateCommand(), "npm update -g agentish");
});
