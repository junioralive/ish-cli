import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { CREDENTIALS_PATH, ISH_DIR } from "./defaults.js";

interface Credentials {
  apiKey: string;
}

function ensureDir(): void {
  mkdirSync(ISH_DIR, { recursive: true, mode: 0o700 });
}

export function readStoredKey(): string | null {
  if (!existsSync(CREDENTIALS_PATH)) return null;
  try {
    const data = JSON.parse(readFileSync(CREDENTIALS_PATH, "utf8")) as Credentials;
    return data.apiKey?.trim() || null;
  } catch {
    return null;
  }
}

export function writeStoredKey(apiKey: string): void {
  ensureDir();
  writeFileSync(CREDENTIALS_PATH, `${JSON.stringify({ apiKey }, null, 2)}\n`, {
    mode: 0o600,
  });
}

export function clearStoredKey(): boolean {
  if (!existsSync(CREDENTIALS_PATH)) return false;
  rmSync(CREDENTIALS_PATH);
  return true;
}

/** Resolve the API key: explicit flag, then env, then stored credentials. */
export function resolveApiKey(flagKey?: string): string | null {
  return flagKey?.trim() || process.env.ISH_API_KEY?.trim() || readStoredKey() || null;
}
