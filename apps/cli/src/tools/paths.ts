import { isAbsolute, relative, resolve } from "node:path";
import { stat } from "node:fs/promises";

export type Json = Record<string, unknown>;

export function parseArgs(raw: string): Json {
  const parsed = JSON.parse(raw || "{}") as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Tool arguments must be an object.");
  }
  return parsed as Json;
}

export function stringArg(args: Json, key: string): string {
  const value = args[key];
  if (typeof value !== "string") throw new Error(`Missing string argument: ${key}`);
  return value;
}

/** Resolve a path safely inside the current project root. */
export function safePath(input: string, root = process.cwd()): string {
  const target = resolve(root, input);
  const rel = relative(root, target);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error("Path must stay inside the current project.");
  }
  return target;
}

const BINARY_HINT = /[\x00-\x08\x0e-\x1f]/;

/** Reject binary or oversized files before reading. */
export async function guardTextFile(path: string, maxBytes = 512_000): Promise<void> {
  const info = await stat(path);
  if (!info.isFile()) throw new Error("Not a file.");
  if (info.size > maxBytes) {
    throw new Error(`File too large (${info.size} bytes). Max ${maxBytes}.`);
  }
}

export function looksBinary(sample: string): boolean {
  return BINARY_HINT.test(sample.slice(0, 4096));
}
