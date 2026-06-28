import type { Capabilities } from "../core/capabilities.js";
import { screen } from "../core/ansi.js";
import { dim, fg, gradientText, sampleGradient } from "../core/color.js";
import { Live } from "../motion/live.js";
import { getTheme } from "../core/theme.js";
import { letterZone, pickWordmark, wordmarkWidth } from "./wordmark.js";

export interface BannerOptions {
  caps: Capabilities;
  stream?: NodeJS.WriteStream;
  version?: string;
  tagline?: string;
  durationMs?: number;
}

export interface SessionHeaderOptions {
  caps: Capabilities;
  stream?: NodeJS.WriteStream;
  version?: string;
  model?: string;
}

/** Wipe the terminal so ish starts on a clean canvas. */
export function clearScreen(stream: NodeJS.WriteStream = process.stdout): void {
  if (!stream.isTTY) return;
  stream.write(screen.clear);
}

/**
 * Compact session header pinned to the top - branding + model on two lines,
 * then a thin rule. Leaves the rest of the screen for the conversation.
 */
export function showSessionHeader(opts: SessionHeaderOptions): void {
  const { caps } = opts;
  const stream = opts.stream ?? process.stdout;
  const title = gradientText("ISH", caps);
  const dot = dim("\u00b7", caps);
  const tag = dim("your terminal coding agent", caps);
  const ver = opts.version ? dim(` v${opts.version}`, caps) : "";

  stream.write(`${title} ${dot} ${tag}${ver}\n`);
  if (opts.model) stream.write(`${dim(`model ${opts.model}`, caps)}\n`);

  const hz = caps.unicode ? "\u2500" : "-";
  const rule = dim(hz.repeat(Math.min(Math.max(24, caps.columns - 4), 56)), caps);
  stream.write(`${rule}\n\n`);
}

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}

function centerPlain(text: string, columns: number): string {
  const len = stripAnsi(text).length;
  const pad = Math.max(0, Math.floor((columns - len) / 2));
  return " ".repeat(pad) + text;
}

/** Paint wordmark rows with per-letter (I/S/H) gradient zones. */
function paintWordmark(caps: Capabilities, shift = 0): string[] {
  const rows = pickWordmark(caps.unicode);
  const accent = getTheme().accent;
  const w = wordmarkWidth(caps.unicode);

  return rows.map((row, rowIndex) => {
    let painted = "";
    for (let i = 0; i < row.length; i++) {
      const ch = row[i]!;
      if (ch === " ") {
        painted += ch;
        continue;
      }
      const zone = letterZone(i, w);
      const base = zone / 2.5;
      const sweep = (i / Math.max(1, w - 1)) * 0.15 + shift * 0.4;
      const t = (base + sweep + rowIndex * 0.02) % 1;
      painted += fg(ch, sampleGradient(accent, t < 0 ? t + 1 : t), caps);
    }
    return painted;
  });
}

/** Wrap painted rows in a subtle rounded frame, centered in the terminal. */
function frameWordmark(caps: Capabilities, rows: string[]): string[] {
  const plainWidth = Math.max(...rows.map((r) => stripAnsi(r).length));
  const inner = plainWidth + 4;
  const theme = getTheme();

  const tl = caps.unicode ? "\u256d" : "+";
  const tr = caps.unicode ? "\u256e" : "+";
  const bl = caps.unicode ? "\u2570" : "+";
  const br = caps.unicode ? "\u256f" : "+";
  const hz = caps.unicode ? "\u2500" : "-";
  const vt = caps.unicode ? "\u2502" : "|";
  const bar = fg(hz, theme.dim, caps);

  const top = centerPlain(`${fg(tl, theme.dim, caps)}${bar.repeat(inner)}${fg(tr, theme.dim, caps)}`, caps.columns);
  const bottom = centerPlain(`${fg(bl, theme.dim, caps)}${bar.repeat(inner)}${fg(br, theme.dim, caps)}`, caps.columns);

  const body = rows.map((row) => {
    const content = row.trimEnd();
    const pad = inner - 2 - stripAnsi(content).length;
    const line = `${fg(vt, theme.dim, caps)} ${content}${" ".repeat(Math.max(0, pad))} ${fg(vt, theme.dim, caps)}`;
    return centerPlain(line, caps.columns);
  });

  return [top, ...body, bottom];
}

/**
 * Startup header: centered ISH wordmark in a light frame, rule, and tagline.
 */
export async function showBanner(opts: BannerOptions): Promise<void> {
  const { caps } = opts;
  const stream = opts.stream ?? process.stdout;
  const tagline = opts.tagline ?? "your terminal coding agent \u2014 because why not?";
  const w = wordmarkWidth(caps.unicode);
  const theme = getTheme();

  const painted = paintWordmark(caps, 0);
  const framed = frameWordmark(caps, painted);
  const divider = centerPlain(gradientText((caps.unicode ? "\u2500" : "-").repeat(Math.min(w + 8, caps.columns - 4)), caps), caps.columns);
  const meta = centerPlain(`${dim(tagline, caps)}${opts.version ? dim(`  v${opts.version}`, caps) : ""}`, caps.columns);

  const settled = ["", ...framed, "", divider, meta, ""];

  if (!caps.motion) {
    stream.write(`${settled.join("\n")}\n`);
    return;
  }

  const live = new Live(caps, stream, 50);
  const duration = opts.durationMs ?? 1000;

  await new Promise<void>((resolve) => {
    live.begin((elapsed) => {
      const shift = (elapsed / duration) % 1;
      const animated = frameWordmark(caps, paintWordmark(caps, shift));
      return [
        "",
        ...animated,
        "",
        centerPlain(gradientText((caps.unicode ? "\u2500" : "-").repeat(Math.min(w + 8, caps.columns - 4)), caps, undefined, shift), caps.columns),
        meta,
        "",
      ];
    });
    setTimeout(() => {
      live.end(settled);
      resolve();
    }, duration);
  });
}

/** Compact one-line "ISH" for help/setup. */
export function compactTitle(caps: Capabilities): string {
  return gradientText("ISH", caps);
}
