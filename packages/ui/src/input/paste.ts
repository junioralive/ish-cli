import type { Capabilities } from "../core/capabilities.js";

export const BRACKET_PASTE_START = "\x1b[200~";
export const BRACKET_PASTE_END = "\x1b[201~";

/** Strip bracketed-paste escape sequences from terminal input. */
export function stripBracketPaste(raw: string): string {
  return raw.replace(/\x1b\[200~/g, "").replace(/\x1b\[201~[\s\S]*/g, "");
}

/** Normalize pasted terminal / clipboard text. */
export function normalizePasteText(raw: string): string {
  return stripBracketPaste(raw)
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

/** A paste this many lines (or chars) or larger collapses into a chip. */
export const COLLAPSE_PASTE_LINES = 2;
export const COLLAPSE_PASTE_CHARS = 400;

export function shouldCollapsePaste(raw: string): boolean {
  const norm = normalizePasteText(raw);
  if (!norm.trim()) return false;
  return norm.split("\n").length >= COLLAPSE_PASTE_LINES || norm.length > COLLAPSE_PASTE_CHARS;
}

/** Compact chip shown in the input box for a collapsed paste. */
export function pasteChip(seq: number, raw: string, caps: Capabilities): string {
  const norm = normalizePasteText(raw);
  const lineCount = norm.split("\n").length;
  if (lineCount >= COLLAPSE_PASTE_LINES) {
    return `[#${seq} +${lineCount} lines]`;
  }
  const ell = caps.unicode ? "\u2026" : "...";
  const firstLine = (norm.split("\n").find((l) => l.trim().length > 0) ?? "").trim();
  const preview = firstLine.length > 10 ? `${firstLine.slice(0, 10)}${ell}` : firstLine || "paste";
  return `[#${seq} ${preview} +${[...norm].length}c]`;
}

/**
 * Reassemble terminal pastes that arrive as many small chunks (line, \\n, line…)
 * instead of one bracketed blob. Flushes after a short idle gap.
 */
export class PasteAccumulator {
  private buf = "";
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly onFlush: (raw: string) => void,
    private readonly idleMs = 50,
  ) {}

  hasPending(): boolean {
    return this.buf.length > 0;
  }

  absorb(frag: string): void {
    this.buf += frag;
    if (this.buf.includes(BRACKET_PASTE_END)) {
      this.flushNow();
      return;
    }
    this.schedule();
  }

  flushNow(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const raw = this.buf;
    this.buf = "";
    const norm = normalizePasteText(raw);
    if (norm.trim()) this.onFlush(norm);
  }

  cancel(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.buf = "";
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flushNow(), this.idleMs);
    if (typeof this.timer.unref === "function") this.timer.unref();
  }
}
