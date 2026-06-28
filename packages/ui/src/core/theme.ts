import type { RGB } from "../core/color.js";

/**
 * A named ish color theme. `accent` is the multi-stop gradient that drives every
 * animation; the rest are semantic colors. Swap themes to restyle the whole CLI.
 */
export interface Theme {
  name: string;
  accent: RGB[];
  dim: RGB;
  ok: RGB;
  warn: RGB;
  error: RGB;
}

const DIM: RGB = { r: 120, g: 120, b: 140 };
const OK: RGB = { r: 74, g: 222, b: 128 };
const WARN: RGB = { r: 255, g: 180, b: 80 };
const ERROR: RGB = { r: 255, g: 95, b: 95 };

export const THEMES: Record<string, Theme> = {
  aurora: {
    name: "aurora",
    accent: [
      { r: 124, g: 92, b: 255 },
      { r: 180, g: 84, b: 255 },
      { r: 255, g: 92, b: 200 },
      { r: 255, g: 120, b: 120 },
    ],
    dim: DIM,
    ok: OK,
    warn: WARN,
    error: ERROR,
  },
  ocean: {
    name: "ocean",
    accent: [
      { r: 34, g: 211, b: 238 },
      { r: 56, g: 189, b: 248 },
      { r: 59, g: 130, b: 246 },
      { r: 129, g: 140, b: 248 },
    ],
    dim: { r: 100, g: 116, b: 139 },
    ok: OK,
    warn: WARN,
    error: ERROR,
  },
  sunset: {
    name: "sunset",
    accent: [
      { r: 251, g: 191, b: 36 },
      { r: 251, g: 113, b: 133 },
      { r: 244, g: 114, b: 182 },
      { r: 167, g: 139, b: 250 },
    ],
    dim: DIM,
    ok: OK,
    warn: WARN,
    error: ERROR,
  },
  ember: {
    name: "ember",
    accent: [
      { r: 250, g: 204, b: 21 },
      { r: 251, g: 146, b: 60 },
      { r: 239, g: 68, b: 68 },
      { r: 220, g: 38, b: 38 },
    ],
    dim: DIM,
    ok: OK,
    warn: WARN,
    error: ERROR,
  },
  matrix: {
    name: "matrix",
    accent: [
      { r: 134, g: 239, b: 172 },
      { r: 74, g: 222, b: 128 },
      { r: 34, g: 197, b: 94 },
      { r: 22, g: 163, b: 74 },
    ],
    dim: { r: 74, g: 110, b: 88 },
    ok: { r: 134, g: 239, b: 172 },
    warn: WARN,
    error: ERROR,
  },
  candy: {
    name: "candy",
    accent: [
      { r: 244, g: 114, b: 182 },
      { r: 232, g: 121, b: 249 },
      { r: 129, g: 140, b: 248 },
      { r: 45, g: 212, b: 191 },
    ],
    dim: DIM,
    ok: OK,
    warn: WARN,
    error: ERROR,
  },
  mono: {
    name: "mono",
    accent: [
      { r: 226, g: 232, b: 240 },
      { r: 148, g: 163, b: 184 },
      { r: 100, g: 116, b: 139 },
      { r: 71, g: 85, b: 105 },
    ],
    dim: { r: 100, g: 116, b: 139 },
    ok: { r: 203, g: 213, b: 225 },
    warn: WARN,
    error: ERROR,
  },
};

let active: Theme = THEMES.aurora!;

export function getTheme(): Theme {
  return active;
}

export function setTheme(name: string): boolean {
  const next = THEMES[name.toLowerCase()];
  if (!next) return false;
  active = next;
  return true;
}

export function listThemes(): string[] {
  return Object.keys(THEMES);
}

/** Apply `ISH_THEME` if set. Returns the active theme name. */
export function applyThemeFromEnv(): string {
  const name = process.env.ISH_THEME?.trim();
  if (name) setTheme(name);
  return active.name;
}
