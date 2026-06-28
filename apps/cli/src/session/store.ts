import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, writeFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { SESSIONS_DIR } from "../config/defaults.js";
import type { ChatMessage } from "../provider/types.js";

const SCHEMA_VERSION = 1;

export interface SessionMeta {
  id: string;
  name: string;
  updatedAt: string;
  cwd: string;
}

export interface SessionRecord {
  schemaVersion: number;
  meta: SessionMeta;
  messages: ChatMessage[];
}

function sessionPath(id: string): string {
  return join(SESSIONS_DIR, `${id}.json`);
}

async function ensureSessionsDir(): Promise<void> {
  await mkdir(SESSIONS_DIR, { recursive: true, mode: 0o700 });
}

function segment(): string {
  return randomBytes(3).toString("hex");
}

/** Safe opaque id: session-a1b2c3-d4e5f6-a7b8c9 */
export function newSessionId(): string {
  return `session-${segment()}-${segment()}-${segment()}`;
}

export function defaultSessionName(cwd = process.cwd()): string {
  const base = basename(cwd) || "project";
  return base;
}

export function sessionNameFromPrompt(prompt: string): string {
  const words = prompt
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .slice(0, 8);
  const name = words.join(" ");
  if (!name) return defaultSessionName();
  return name.length <= 54 ? name : `${name.slice(0, 51)}...`;
}

/** Collapse home dir to ~ for display. */
export function formatSessionCwd(cwd: string): string {
  const home = homedir();
  if (cwd === home) return "~";
  if (cwd.startsWith(home + "/")) return `~${cwd.slice(home.length)}`;
  return cwd;
}

/** Human-friendly relative time: 6hr ago, 1 day ago, just now. */
export function formatTimeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "unknown";

  const sec = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (sec < 45) return "just now";

  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;

  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}hr ago`;

  const day = Math.floor(hr / 24);
  if (day < 7) return day === 1 ? "1 day ago" : `${day} days ago`;

  const week = Math.floor(day / 7);
  if (week < 5) return week === 1 ? "1 wk ago" : `${week} wk ago`;

  const month = Math.floor(day / 30);
  return month === 1 ? "1 mo ago" : `${month} mo ago`;
}

export async function listSessions(): Promise<SessionMeta[]> {
  await ensureSessionsDir();
  const files = await readdir(SESSIONS_DIR);
  const sessions: SessionMeta[] = [];

  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    try {
      const raw = await readFile(join(SESSIONS_DIR, file), "utf8");
      const record = JSON.parse(raw) as SessionRecord;
      if (record.meta) sessions.push(record.meta);
    } catch {
      /* skip corrupt files */
    }
  }

  return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function saveSession(id: string, name: string, messages: ChatMessage[], cwd: string): Promise<void> {
  await ensureSessionsDir();
  const record: SessionRecord = {
    schemaVersion: SCHEMA_VERSION,
    meta: { id, name, updatedAt: new Date().toISOString(), cwd },
    messages,
  };
  await writeFile(sessionPath(id), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
}

export async function loadSession(id: string): Promise<SessionRecord | null> {
  try {
    const raw = await readFile(sessionPath(id), "utf8");
    return JSON.parse(raw) as SessionRecord;
  } catch {
    return null;
  }
}

export async function deleteSession(id: string): Promise<boolean> {
  try {
    await rm(sessionPath(id));
    return true;
  } catch {
    return false;
  }
}
