import assert from "node:assert/strict";
import test from "node:test";
import { formatTrace, isDebugEnabled } from "../src/telemetry/trace.js";

test("isDebugEnabled accepts explicit truthy debug flags", () => {
  assert.equal(isDebugEnabled({ ISH_DEBUG: "1" }), true);
  assert.equal(isDebugEnabled({ ISH_DEBUG: "true" }), true);
  assert.equal(isDebugEnabled({ ISH_DEBUG: "yes" }), true);
});

test("isDebugEnabled is disabled by default", () => {
  assert.equal(isDebugEnabled({}), false);
  assert.equal(isDebugEnabled({ ISH_DEBUG: "0" }), false);
});

test("formatTrace produces compact key-value output", () => {
  assert.equal(
    formatTrace("tool.duration", { tool: "read_file", ok: true, ms: 12, skipped: undefined }),
    "[ish:debug] tool.duration tool=read_file ok=true ms=12",
  );
});
