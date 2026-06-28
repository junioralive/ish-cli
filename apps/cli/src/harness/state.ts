import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const DEFAULT_STATE_PATH = join(homedir(), ".ish", "state.json");

function statePath(): string {
  return process.env.ISH_STATE_PATH?.trim() || DEFAULT_STATE_PATH;
}

export type CavemanMode = "off" | "lite" | "full" | "ultra" | "wenyan-lite" | "wenyan" | "wenyan-ultra";

export interface IshState {
  caveman?: CavemanMode;
  /** Set after first-run model/theme onboarding. */
  onboarded?: boolean;
}

let cached: IshState | null = null;
/** Plan mode is per-session only — always off when ish starts. */
let sessionPlanMode = false;

export async function loadIshState(): Promise<IshState> {
  if (cached) return cached;
  try {
    await access(statePath());
    cached = JSON.parse(await readFile(statePath(), "utf8")) as IshState;
  } catch {
    cached = {};
  }
  return cached;
}

export async function saveIshState(state: IshState): Promise<void> {
  cached = state;
  await mkdir(dirname(statePath()), { recursive: true });
  await writeFile(statePath(), JSON.stringify(state, null, 2));
}

export async function getCavemanMode(): Promise<CavemanMode> {
  return (await loadIshState()).caveman ?? "off";
}

export async function setCavemanMode(mode: CavemanMode): Promise<void> {
  const state = await loadIshState();
  state.caveman = mode;
  await saveIshState(state);
}

export function resetIshStateCache(): void {
  cached = null;
  sessionPlanMode = false;
}

export function peekCavemanMode(): CavemanMode {
  return cached?.caveman ?? "off";
}

export async function getPlanMode(): Promise<boolean> {
  return sessionPlanMode;
}

export async function setPlanMode(enabled: boolean): Promise<void> {
  sessionPlanMode = enabled;
}

export function peekPlanMode(): boolean {
  return sessionPlanMode;
}

export async function isOnboarded(): Promise<boolean> {
  return (await loadIshState()).onboarded === true;
}

export async function markOnboarded(): Promise<void> {
  const state = await loadIshState();
  state.onboarded = true;
  await saveIshState(state);
}
