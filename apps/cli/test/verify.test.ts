import assert from "node:assert/strict";
import test from "node:test";
import {
  formatVerificationObservation,
  planVerification,
  repairLimitMessage,
  type VerifyPlan,
} from "../src/agent/verify.js";
import type { ProjectFacts } from "../src/project/indexer.js";

const facts: ProjectFacts = {
  cwd: "/tmp/project",
  name: "project",
  scripts: ["test", "typecheck", "build"],
  sourceDirs: ["src"],
  configFiles: ["package.json"],
  ignoredDirs: ["node_modules"],
  testCommand: "npm test",
};

test("planVerification chooses build for package changes", () => {
  assert.deepEqual(planVerification(["package.json"], facts), {
    command: "npm run build",
    label: "build",
  });
});

test("planVerification chooses typecheck for TypeScript changes", () => {
  assert.deepEqual(planVerification(["src/app.ts"], facts), {
    command: "npm run typecheck",
    label: "typecheck",
  });
});

test("planVerification falls back to test command", () => {
  assert.deepEqual(planVerification(["README.md"], facts), {
    command: "npm test",
    label: "verify",
  });
});

test("formatVerificationObservation includes attempt and command", () => {
  const plan: VerifyPlan = { command: "npm test", label: "test" };
  const text = formatVerificationObservation(plan, { ok: false, output: "boom" }, 2);
  assert.match(text, /failed on attempt 2/);
  assert.match(text, /Command: npm test/);
  assert.match(text, /boom/);
});

test("repairLimitMessage tells model to stop editing", () => {
  const plan: VerifyPlan = { command: "npm test", label: "test" };
  const text = repairLimitMessage(plan, { ok: false, output: "still broken" }, 2);
  assert.match(text, /still failing after 2 repair attempts/);
  assert.match(text, /Do not attempt more edits/);
  assert.match(text, /still broken/);
});
