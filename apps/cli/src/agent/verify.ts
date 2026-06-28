import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ProjectFacts } from "../project/indexer.js";

const execFileAsync = promisify(execFile);

export interface VerifyPlan {
  command: string;
  label: string;
}

export interface VerifyResult {
  ok: boolean;
  output: string;
}

/** Infer the cheapest useful verification after file edits. */
export function planVerification(changedPaths: string[], facts: ProjectFacts): VerifyPlan | null {
  if (changedPaths.length === 0) return null;

  const ts = changedPaths.some((p) => p.endsWith(".ts") || p.endsWith(".tsx"));
  const py = changedPaths.some((p) => p.endsWith(".py"));
  const pkg = changedPaths.some((p) => p.endsWith("package.json"));

  if (pkg && facts.scripts.includes("build")) {
    return { command: "npm run build", label: "build" };
  }
  if (ts && facts.scripts.includes("typecheck")) {
    return { command: "npm run typecheck", label: "typecheck" };
  }
  if (ts && facts.scripts.includes("test")) {
    return { command: "npm test", label: "test" };
  }
  if (py && facts.scripts.includes("test")) {
    return { command: "npm test", label: "test" };
  }
  if (facts.testCommand) {
    return { command: facts.testCommand, label: "verify" };
  }
  return null;
}

export function formatVerificationObservation(plan: VerifyPlan, result: VerifyResult, attempt: number): string {
  const status = result.ok ? "passed" : "failed";
  return [
    `Verification (${plan.label}) ${status} on attempt ${attempt}.`,
    `Command: ${plan.command}`,
    result.output.slice(0, 1200),
  ]
    .filter(Boolean)
    .join("\n");
}

export function repairLimitMessage(plan: VerifyPlan, result: VerifyResult, attempts: number): string {
  return [
    `Verification (${plan.label}) is still failing after ${attempts} repair attempt${attempts === 1 ? "" : "s"}.`,
    `Command: ${plan.command}`,
    "Do not attempt more edits for this turn. Summarize what changed, the remaining failure, and what the user should do next.",
    result.output.slice(0, 1200),
  ].join("\n");
}

export async function runVerification(plan: VerifyPlan, cwd: string): Promise<VerifyResult> {
  try {
    const { stdout, stderr } = await execFileAsync("bash", ["-lc", plan.command], {
      cwd,
      maxBuffer: 24_000,
      timeout: 90_000,
    });
    const output = [stdout, stderr].filter(Boolean).join("\n") || "(no output)";
    return { ok: true, output };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    const output = [e.stdout, e.stderr, e.message].filter(Boolean).join("\n") || "verification failed";
    return { ok: false, output };
  }
}
