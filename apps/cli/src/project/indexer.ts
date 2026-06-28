import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface ProjectFacts {
  cwd: string;
  name: string;
  packageManager?: string;
  scripts: string[];
  sourceDirs: string[];
  configFiles: string[];
  ignoredDirs: string[];
  gitRoot?: string;
  gitDirty?: boolean;
  testCommand?: string;
}

async function detectGit(root: string): Promise<{ root?: string; dirty?: boolean }> {
  try {
    const { stdout: top } = await execFileAsync("git", ["rev-parse", "--show-toplevel"], { cwd: root });
    const gitRoot = top.trim();
    const { stdout: status } = await execFileAsync("git", ["status", "--porcelain"], { cwd: root });
    return { root: gitRoot, dirty: status.trim().length > 0 };
  } catch {
    return {};
  }
}

async function readPackageJson(root: string): Promise<{ scripts: string[]; pm?: string }> {
  const pkgPath = join(root, "package.json");
  if (!existsSync(pkgPath)) return { scripts: [] };
  try {
    const raw = await readFile(pkgPath, "utf8");
    const pkg = JSON.parse(raw) as { scripts?: Record<string, string> };
    const scripts = Object.keys(pkg.scripts ?? {});
    let pm: string | undefined;
    if (existsSync(join(root, "pnpm-lock.yaml"))) pm = "pnpm";
    else if (existsSync(join(root, "yarn.lock"))) pm = "yarn";
    else if (existsSync(join(root, "package-lock.json"))) pm = "npm";
    return { scripts, pm };
  } catch {
    return { scripts: [] };
  }
}

function detectSourceDirs(root: string): string[] {
  const candidates = ["src", "apps", "packages", "lib", "test", "tests"];
  return candidates.filter((d) => existsSync(join(root, d)));
}

function detectConfigFiles(root: string): string[] {
  const candidates = [
    "package.json",
    "tsconfig.json",
    "tsconfig.base.json",
    "vite.config.ts",
    "next.config.js",
    "eslint.config.js",
    ".eslintrc",
    ".prettierrc",
    ".gitignore",
    "README.md",
  ];
  return candidates.filter((file) => existsSync(join(root, file)));
}

async function detectIgnoredDirs(root: string): Promise<string[]> {
  const defaults = ["node_modules", "dist", "build", ".git", ".next", "coverage"].filter((dir) =>
    existsSync(join(root, dir)),
  );
  const gitignore = join(root, ".gitignore");
  if (!existsSync(gitignore)) return defaults;

  try {
    const raw = await readFile(gitignore, "utf8");
    const fromGitignore = raw
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => line.replace(/^\//, "").replace(/\/$/, ""))
      .filter((line) => line && !line.includes("*") && !line.includes("!"))
      .filter((line) => existsSync(join(root, line)));
    return [...new Set([...defaults, ...fromGitignore])].slice(0, 12);
  } catch {
    return defaults;
  }
}

/** Build compact project facts for the system prompt. */
export async function buildProjectIndex(cwd = process.cwd()): Promise<ProjectFacts> {
  const name = basename(cwd) || "project";
  const { scripts, pm } = await readPackageJson(cwd);
  const git = await detectGit(cwd);
  const testCommand = scripts.includes("test")
    ? "npm test"
    : scripts.includes("typecheck")
      ? "npm run typecheck"
      : undefined;

  return {
    cwd,
    name,
    packageManager: pm,
    scripts: scripts.slice(0, 12),
    sourceDirs: detectSourceDirs(cwd),
    configFiles: detectConfigFiles(cwd),
    ignoredDirs: await detectIgnoredDirs(cwd),
    gitRoot: git.root,
    gitDirty: git.dirty,
    testCommand,
  };
}

export function formatProjectFacts(facts: ProjectFacts): string {
  const lines = [
    `Project: ${facts.name}`,
    `Cwd: ${facts.cwd}`,
  ];
  if (facts.packageManager) lines.push(`Package manager: ${facts.packageManager}`);
  if (facts.scripts.length) lines.push(`Scripts: ${facts.scripts.join(", ")}`);
  if (facts.sourceDirs.length) lines.push(`Source dirs: ${facts.sourceDirs.join(", ")}`);
  if (facts.configFiles.length) lines.push(`Config files: ${facts.configFiles.join(", ")}`);
  if (facts.ignoredDirs.length) lines.push(`Ignored dirs: ${facts.ignoredDirs.join(", ")}`);
  if (facts.gitRoot) lines.push(`Git: ${facts.gitRoot}${facts.gitDirty ? " (dirty)" : ""}`);
  if (facts.testCommand) lines.push(`Suggested verify: ${facts.testCommand}`);
  return lines.join("\n");
}
