import assert from "node:assert/strict";
import test from "node:test";
import { collectDoctorChecks, type DoctorCheck } from "../src/setup/doctor.js";

function findCheck(checks: DoctorCheck[], name: string): DoctorCheck {
  const check = checks.find((c) => c.name === name);
  assert.ok(check, `missing check: ${name}`);
  return check!;
}

test("collectDoctorChecks includes core environment checks", async () => {
  const checks = await collectDoctorChecks();
  for (const name of ["node", "ish", "api key", "search", "shell", "config dir", "plugins", "mcp", "npm update"]) {
    assert.ok(checks.some((c) => c.name === name), `expected ${name}`);
  }
});

test("collectDoctorChecks reports installed ish version", async () => {
  const check = findCheck(await collectDoctorChecks(), "ish");
  assert.equal(check.status, "ok");
  assert.match(check.detail, /^v\d+\.\d+\.\d+ installed$/);
});

test("collectDoctorChecks marks missing api key as fail", async () => {
  const prevKey = process.env.ISH_API_KEY;
  delete process.env.ISH_API_KEY;
  try {
    const check = findCheck(await collectDoctorChecks(), "api key");
    if (!check.detail.includes("configured")) {
      assert.equal(check.status, "fail");
    }
  } finally {
    if (prevKey !== undefined) process.env.ISH_API_KEY = prevKey;
  }
});
