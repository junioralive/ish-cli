import type { Capabilities } from "./capabilities.js";
import { getTheme } from "./theme.js";

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export const ESC = "\x1b[";
export const RESET = "\x1b[0m";

/** The ish signature palette: a violet -> magenta -> coral accent gradient. */
export const ISH_GRADIENT: RGB[] = [
  { r: 124, g: 92, b: 255 }, // violet
  { r: 180, g: 84, b: 255 }, // purple
  { r: 255, g: 92, b: 200 }, // magenta
  { r: 255, g: 120, b: 120 }, // coral
];

export const ISH_DIM: RGB = { r: 120, g: 120, b: 140 };

function clamp(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

export function lerp(a: RGB, b: RGB, t: number): RGB {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  };
}

/** Sample a multi-stop gradient at position t in [0,1]. */
export function sampleGradient(stops: RGB[], t: number): RGB {
  if (stops.length === 0) return { r: 255, g: 255, b: 255 };
  if (stops.length === 1) return stops[0]!;
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(scaled));
  return lerp(stops[i]!, stops[i + 1]!, scaled - i);
}

function rgbToAnsi256(c: RGB): number {
  const { r, g, b } = c;
  if (r === g && g === b) {
    if (r < 8) return 16;
    if (r > 248) return 231;
    return Math.round(((r - 8) / 247) * 24) + 232;
  }
  return (
    16 +
    36 * Math.round((r / 255) * 5) +
    6 * Math.round((g / 255) * 5) +
    Math.round((b / 255) * 5)
  );
}

/** Wrap text in a foreground color appropriate to the terminal's capability. */
export function fg(text: string, c: RGB, caps: Capabilities): string {
  if (!caps.color) return text;
  if (caps.truecolor) {
    return `${ESC}38;2;${clamp(c.r)};${clamp(c.g)};${clamp(c.b)}m${text}${RESET}`;
  }
  return `${ESC}38;5;${rgbToAnsi256(c)}m${text}${RESET}`;
}

export function dim(text: string, caps: Capabilities): string {
  if (!caps.color) return text;
  return `${ESC}2m${text}${RESET}`;
}

/** Open a background color that stays active until a RESET / newline. */
export function bgOpen(c: RGB, caps: Capabilities): string {
  if (!caps.color) return "";
  if (caps.truecolor) {
    return `${ESC}48;2;${clamp(c.r)};${clamp(c.g)};${clamp(c.b)}m`;
  }
  return `${ESC}48;5;${rgbToAnsi256(c)}m`;
}

/** A foreground color escape that stays active until a RESET. */
export function fgOpen(c: RGB, caps: Capabilities): string {
  if (!caps.color) return "";
  if (caps.truecolor) {
    return `${ESC}38;2;${clamp(c.r)};${clamp(c.g)};${clamp(c.b)}m`;
  }
  return `${ESC}38;5;${rgbToAnsi256(c)}m`;
}

export function bold(text: string, caps: Capabilities): string {
  if (!caps.color) return text;
  return `${ESC}1m${text}${RESET}`;
}

/**
 * Paint a string with a horizontal gradient, character by character.
 * `shift` rotates the gradient so callers can animate a moving sweep.
 */
export function gradientText(
  text: string,
  caps: Capabilities,
  stops: RGB[] = getTheme().accent,
  shift = 0,
): string {
  if (!caps.color) return text;
  const chars = [...text];
  const n = Math.max(1, chars.length - 1);
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    if (ch === " ") {
      out += ch;
      continue;
    }
    const t = (i / n + shift) % 1;
    out += fg(ch, sampleGradient(stops, t < 0 ? t + 1 : t), caps);
  }
  return out;
}

/** Green +N / red -N diff counters, e.g. `(+18 / -4)`. */
export function formatDiffStats(adds: number, dels: number, caps: Capabilities): string {
  const plus = fg(`+${adds}`, getTheme().ok, caps);
  const minus = fg(`-${dels}`, getTheme().error, caps);
  return `${dim("(", caps)}${plus}${dim(" / ", caps)}${minus}${dim(")", caps)}`;
}

/** Settled edit summary: `Applied 3 edits (+18 / -4)`. */
export function formatEditSummary(
  edits: number,
  adds: number,
  dels: number,
  caps: Capabilities,
): string {
  const noun = edits === 1 ? "edit" : "edits";
  return `${dim("Applied", caps)} ${edits} ${noun} ${formatDiffStats(adds, dels, caps)}`;
}
