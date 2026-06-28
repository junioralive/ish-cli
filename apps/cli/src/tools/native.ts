import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative } from "node:path";
import { promisify } from "node:util";
import type { Capabilities } from "agentish-ui";
import { LIMITS } from "../config/defaults.js";
import { trace } from "../telemetry/trace.js";
import { confirmAction, ToolPolicy, toolConfirmTitle } from "./policy.js";
import { guardTextFile, looksBinary, parseArgs, safePath, stringArg, type Json } from "./paths.js";
import { resolveRipgrepPath } from "./binaries.js";

const execFileAsync = promisify(execFile);

export interface ToolResult {
  name: string;
  ok: boolean;
  content: string;
  observation?: ToolObservation;
}

export interface ToolObservation {
  operation: string;
  path?: string;
  digest: string;
  preview: string;
  truncated: boolean;
  exitCode?: number;
  lineRange?: string;
}

function digest(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16).padStart(8, "0");
}

function truncateOutput(text: string, max = LIMITS.maxToolOutputChars): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  trace("tool.output_truncated", { chars: text.length, max });
  return { text: text.slice(0, max) + `\n… (${text.length - max} chars truncated)`, truncated: true };
}

function makeObservation(
  operation: string,
  raw: string,
  meta: Partial<ToolObservation> = {},
): ToolObservation {
  const { text, truncated } = truncateOutput(raw);
  return {
    operation,
    digest: digest(raw),
    preview: text,
    truncated,
    ...meta,
  };
}

function formatObservation(obs: ToolObservation): string {
  const parts = [`op=${obs.operation}`, `digest=${obs.digest}`];
  if (obs.path) parts.push(`path=${obs.path}`);
  if (obs.exitCode !== undefined) parts.push(`exit=${obs.exitCode}`);
  if (obs.lineRange) parts.push(`lines=${obs.lineRange}`);
  if (obs.truncated) parts.push("truncated=true");
  return `${parts.join(" ")}\n${obs.preview}`;
}

function isMissingBinary(err: unknown): boolean {
  return (err as { code?: string })?.code === "ENOENT";
}

async function ripgrep(pattern: string, root: string, glob: string, rgBin: string): Promise<string> {
  const args = ["-n", pattern, root];
  if (glob && glob !== "*") args.splice(0, 0, "-g", glob);
  const { stdout } = await execFileAsync(rgBin, args, { maxBuffer: LIMITS.maxToolOutputChars });
  return stdout || "(no matches)";
}

async function systemGrep(pattern: string, root: string, glob: string): Promise<string> {
  const args = ["-rnI", "--exclude-dir=node_modules", "--exclude-dir=.git"];
  if (glob && glob !== "*") args.push(`--include=${glob}`);
  args.push("-e", pattern, root);
  const { stdout } = await execFileAsync("grep", args, { maxBuffer: LIMITS.maxToolOutputChars });
  return stdout || "(no matches)";
}

async function grepFiles(pattern: string, root: string, glob: string): Promise<string> {
  const rgBin = await resolveRipgrepPath();
  if (rgBin) {
    try {
      return await ripgrep(pattern, root, glob, rgBin);
    } catch (err: unknown) {
      const e = err as { stdout?: string; code?: number | string };
      if (e.code === 1) return e.stdout || "(no matches)";
      if (!isMissingBinary(err)) {
        return `grep failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
  }

  try {
    return await systemGrep(pattern, root, glob);
  } catch (err: unknown) {
    const e = err as { stdout?: string; code?: number | string };
    if (e.code === 1) return e.stdout || "(no matches)";
    return `grep failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}

async function editFile(path: string, oldString: string, newString: string, root: string): Promise<string> {
  await guardTextFile(path);
  const content = await readFile(path, "utf8");
  const count = content.split(oldString).length - 1;
  if (count === 0) throw new Error("old_string not found.");
  if (count > 1) throw new Error("old_string is not unique; include more context.");
  const updated = content.replace(oldString, newString);
  await writeFile(path, updated, "utf8");
  return `Edited ${relative(root, path)} (+${newString.length - oldString.length} chars net)`;
}

async function runCommand(command: string, cwdRel: string, root: string): Promise<{ stdout: string; exitCode: number }> {
  const cwd = cwdRel ? safePath(cwdRel, root) : root;
  try {
    const { stdout, stderr } = await execFileAsync("bash", ["-lc", command], {
      cwd,
      maxBuffer: LIMITS.maxToolOutputChars,
      timeout: 60_000,
    });
    const out = [stdout, stderr].filter(Boolean).join("\n") || "(no output)";
    return { stdout: out, exitCode: 0 };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number; message?: string };
    const out = [e.stdout, e.stderr, e.message].filter(Boolean).join("\n");
    return { stdout: out || "command failed", exitCode: typeof e.code === "number" ? e.code : 1 };
  }
}

export interface ToolRunContext {
  policy: ToolPolicy;
  caps: Capabilities;
  root?: string;
  onFileChanged?: (path: string) => void;
  planMode?: boolean;
}

export async function runNativeTool(
  name: string,
  rawArgs: string,
  ctx: ToolRunContext,
): Promise<ToolResult> {
  try {
    const root = ctx.root ?? process.cwd();
    const decision = ctx.policy.evaluate(name);
    if (!decision.allowed) {
      return { name, ok: false, content: decision.reason ?? "Tool not allowed." };
    }

    const args = parseArgs(rawArgs);

    if (ctx.planMode) {
      const blocked = blockedByPlanMode(name, args, root);
      if (blocked) return { name, ok: false, content: blocked };
    }

    if (decision.needsConfirm) {
      const detail = summarizeArgs(name, args);
      const ok = await confirmAction(toolConfirmTitle(name), detail, ctx.caps);
      if (!ok) {
        return { name, ok: false, content: "User declined." };
      }
    }

    if (name === "read_file") {
      const file = safePath(stringArg(args, "path"), root);
      await guardTextFile(file);
      const content = await readFile(file, "utf8");
      if (looksBinary(content)) throw new Error("Binary file; cannot read as text.");
      const obs = makeObservation("read", content, { path: relative(root, file) });
      return { name, ok: true, content: formatObservation(obs), observation: obs };
    }

    if (name === "list_files") {
      const dir = safePath(stringArg(args, "path"), root);
      const entries = await readdir(dir, { withFileTypes: true });
      const lines = entries.map((e) => `${e.isDirectory() ? "dir " : "file"} ${e.name}`);
      const raw = lines.join("\n") || "(empty)";
      const obs = makeObservation("list", raw, { path: relative(root, dir) });
      return { name, ok: true, content: formatObservation(obs), observation: obs };
    }

    if (name === "grep_files") {
      const pattern = stringArg(args, "pattern");
      const pathArg = stringArg(args, "path");
      const glob = stringArg(args, "glob");
      const searchRoot = safePath(pathArg, root);
      const raw = await grepFiles(pattern, searchRoot, glob === "" ? "*" : glob);
      const obs = makeObservation("grep", raw, { path: relative(root, searchRoot) });
      return { name, ok: true, content: formatObservation(obs), observation: obs };
    }

    if (name === "edit_file") {
      const file = safePath(stringArg(args, "path"), root);
      const msg = await editFile(file, stringArg(args, "old_string"), stringArg(args, "new_string"), root);
      ctx.onFileChanged?.(file);
      const obs = makeObservation("edit", msg, { path: relative(root, file) });
      return { name, ok: true, content: formatObservation(obs), observation: obs };
    }

    if (name === "write_file") {
      const file = safePath(stringArg(args, "path"), root);
      const content = stringArg(args, "content");
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content, "utf8");
      ctx.onFileChanged?.(file);
      const msg = `Wrote ${relative(root, file)} (${content.length} bytes)`;
      const obs = makeObservation("write", msg, { path: relative(root, file) });
      return { name, ok: true, content: formatObservation(obs), observation: obs };
    }

    if (name === "run_command") {
      const command = stringArg(args, "command");
      const cwd = stringArg(args, "cwd");
      const { stdout, exitCode } = await runCommand(command, cwd, root);
      const obs = makeObservation("run", stdout, { exitCode });
      return {
        name,
        ok: exitCode === 0,
        content: formatObservation(obs),
        observation: obs,
      };
    }

    return { name, ok: false, content: `Unknown tool: ${name}` };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { name, ok: false, content: message };
  }
}

function summarizeArgs(name: string, args: Json): string {
  if (name === "write_file" || name === "edit_file") {
    return String(args.path ?? name);
  }
  if (name === "run_command") {
    return String(args.command ?? name);
  }
  return name;
}

function blockedByPlanMode(name: string, args: Json, root: string): string | null {
  if (name === "run_command") {
    return "Plan mode is active: shell commands are blocked until the user approves execution.";
  }
  if (name !== "write_file" && name !== "edit_file") return null;

  try {
    const file = safePath(stringArg(args, "path"), root);
    if (relative(root, file) === "plan.md") return null;
  } catch {
    return "Plan mode is active: only plan.md may be written.";
  }

  return "Plan mode is active: only plan.md may be written. Ask the user to approve execution before editing source files.";
}
