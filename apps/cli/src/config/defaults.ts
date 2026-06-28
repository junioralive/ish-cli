import { homedir } from "node:os";
import { join } from "node:path";

export const ISH_DIR = process.env.ISH_HOME ?? join(homedir(), ".ish");
export const CREDENTIALS_PATH = join(ISH_DIR, "credentials.json");
export const SESSIONS_DIR = join(ISH_DIR, "sessions");

export const DEFAULTS = {
  baseUrl: process.env.ISH_BASE_URL ?? "https://api.ish.chat/v1",
  model: process.env.ISH_MODEL ?? "claude-sonnet-4.6",
};

export const VERSION = "0.2.0";

/** npm package name (global install). */
export const NPM_PACKAGE = "agentish";

/** Runtime limits for agent turns. */
export const LIMITS = {
  maxToolSteps: 12,
  maxVerificationRepairAttempts: 2,
  maxRepeatedObservations: 2,
  maxToolOutputChars: 12_000,
  maxTurnWallMs: 120_000,
  contextCharBudget: 80_000,
  observationPreviewChars: 400,
};
