import { createInterface } from "node:readline/promises";
import { emitKeypressEvents } from "node:readline";
import { cursor, screen, upBy } from "../core/ansi.js";
import type { Capabilities } from "../core/capabilities.js";
import { RESET, bgOpen, bold, dim, fg, fgOpen, gradientText, sampleGradient, type RGB } from "../core/color.js";
import { getTheme } from "../core/theme.js";
import {
  getLiveStatusLine,
  isInputHeld,
  setInputRenderHooks,
  setInputSessionActive,
} from "./session.js";
import { deleteToLineEnd, deleteToLineStart, deleteWordBefore, pushPromptHistory } from "./edit.js";
import {
  imageChip,
  isNewlineShortcut,
  isPasteImageShortcut,
  isPasteTextShortcut,
  newlineKeyLabel,
  readClipboardImage,
  readClipboardText,
} from "./clipboard.js";
import { normalizePasteText, pasteChip, shouldCollapsePaste } from "./paste.js";

export { pasteChip } from "./paste.js";

type ResizeableStream = NodeJS.WriteStream & {
  on?: (event: "resize", listener: () => void) => NodeJS.WriteStream;
  removeListener?: (event: "resize", listener: () => void) => NodeJS.WriteStream;
};

export interface PromptImage {
  mime: string;
  base64: string;
}

export interface PromptResult {
  text: string;
  /** Base64 images referenced by [Image N] chips in the submitted text. */
  images?: PromptImage[];
  eof: boolean;
  /** Second ctrl+c - caller should exit. */
  sigint?: boolean;
  /** First empty ctrl+c - show "ctrl+c again to exit", stay in session. */
  sigintHint?: boolean;
  /** Caller should handle a pending overlay (e.g. tool approval) and resume input. */
  yield?: boolean;
}

/** One selectable slash command shown in the `/` menu. */
export interface SlashCommandSpec {
  name: string;
  arg?: string;
  desc: string;
}

export interface MessagePromptOptions {
  caps: Capabilities;
  label?: string;
  columns?: number;
  /** Footer shown under the box on the first message only. */
  hint?: string | (() => string);
  /** Persistent strip below the input box (e.g. active plan mode). */
  modeFooter?: string | (() => string | null);
  /** Shift+Tab invokes this toggle while the prompt is active. */
  onPlanToggle?: () => void | Promise<void>;
  /** Commands offered in the `/` menu. */
  commands?: SlashCommandSpec[];
  /** Commands shown when the user has typed only `/`. */
  defaultMenu?: SlashCommandSpec[];
  /** Restore a partially typed message after a yield. */
  initialText?: string;
  /** When true, exit early so the caller can show an overlay (tool approval, etc.). */
  shouldYield?: () => boolean;
  /** Previous submitted prompts — ↑/↓ navigate when set. */
  history?: string[];
  /**
   * Shared registry mapping a collapsed paste chip (placeholder shown in the
   * box) to its full text. Lifted to the caller so chips survive yields and
   * history navigation. Defaults to a per-call map.
   */
  pasteStore?: Map<string, string>;
  /** Maps `[Image N]` chips to base64 image payloads. */
  imageStore?: Map<string, PromptImage>;
}

/** Dark slate the whole input row is painted with. */
const FIELD_BG: RGB = { r: 26, g: 29, b: 42 };
const FIELD_FG: RGB = { r: 226, g: 230, b: 245 };
/** Visible width of the caret prefix: "  | > " => 6 columns. */
const PREFIX_WIDTH = 6;
const MENU_MAX = 8;
/** Milliseconds within which a second empty ctrl+c exits. */
const EXIT_WINDOW_MS = 2000;
let lastEmptyExitAt = 0;

const IMAGE_CHIP_RE = /\[Image \d+\]/g;

function stripImageChips(text: string): string {
  return text.replace(IMAGE_CHIP_RE, " ").replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n").replace(/  +/g, " ").trim();
}

function collectImages(text: string, store: Map<string, PromptImage>): PromptImage[] {
  const found: PromptImage[] = [];
  for (const match of text.matchAll(IMAGE_CHIP_RE)) {
    const img = store.get(match[0]);
    if (img) found.push(img);
  }
  return found;
}

function columnsOf(caps: Capabilities, opts: { columns?: number }): number {
  return opts.columns ?? process.stdout.columns ?? caps.columns ?? 80;
}

function bindResize(stream: NodeJS.WriteStream, onResize: () => void): () => void {
  const resizeable = stream as ResizeableStream;
  if (typeof resizeable.on !== "function" || typeof resizeable.removeListener !== "function") {
    return () => {};
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  const handler = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      onResize();
    }, 25);
    if (typeof timer.unref === "function") timer.unref();
  };

  resizeable.on("resize", handler);
  return () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    resizeable.removeListener?.("resize", handler);
  };
}

export function inputHint(caps: Capabilities): string {
  const dot = dim(`  \u00b7  `, caps);
  return (
    dim(`  enter to send`, caps) +
    dot +
    dim(newlineKeyLabel(), caps) +
    dot +
    dim(`\u2191 history`, caps) +
    dot +
    dim(`/shortcuts for keys`, caps) +
    dot +
    dim(`exit to quit`, caps)
  );
}

/** Contextual hint shown after the first message: commands + working dir. */
export function sessionHint(caps: Capabilities, cwd: string, status?: string): string {
  const base =
    dim(`  use `, caps) +
    fg(`/`, sampleGradient(getTheme().accent, 0.3), caps) +
    dim(` for commands`, caps) +
    dim(`  \u00b7  `, caps) +
    dim(cwd, caps);
  if (!status) return base;
  return base + dim(`  \u00b7  ${status}`, caps);
}

function strip(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}

/**
 * Truncate a styled string to a visible column width without splitting ANSI
 * escape sequences. Keeps in-place redraws aligned by guaranteeing rows never
 * wrap past the terminal width.
 */
function clipStyled(s: string, width: number): string {
  if (width <= 0) return "";
  let visible = 0;
  let out = "";
  let i = 0;
  let truncated = false;
  while (i < s.length) {
    if (s[i] === "\x1b") {
      // eslint-disable-next-line no-control-regex
      const m = /^\x1b\[[0-9;]*m/.exec(s.slice(i));
      if (m) {
        out += m[0];
        i += m[0].length;
        continue;
      }
    }
    if (visible >= width) {
      truncated = true;
      break;
    }
    out += s[i];
    visible++;
    i++;
  }
  if (truncated) out += RESET;
  return out;
}

/** A full-width row painted on the dark field, with optional leading content. */
function fieldRow(caps: Capabilities, columns: number, content: string, plainLen: number): string {
  if (!caps.color) return content;
  // Reserve the final column: writing into the last cell puts terminals into a
  // deferred-wrap state that desyncs the in-place redraw row math (and leaves
  // ghost rows behind after a resize).
  const pad = Math.max(0, columns - 1 - plainLen);
  return bgOpen(FIELD_BG, caps) + content + " ".repeat(pad) + RESET;
}

function padRow(caps: Capabilities, columns: number): string {
  // Blank spacer above/below the input — keeps the dark field but drops the
  // left bar so only the active input line shows the caret rail.
  if (!caps.color) return "";
  return fieldRow(caps, columns, "", 0);
}

type RowGlyph = "prompt" | "cont" | "wrap";

function inputRow(caps: Capabilities, columns: number, buffer: string, kind: RowGlyph): string {
  const theme = getTheme();
  const bar = caps.unicode ? "\u2502" : "|";
  const glyph =
    kind === "prompt"
      ? caps.unicode
        ? "\u276f"
        : ">"
      : kind === "cont"
        ? caps.unicode
          ? "\u2026"
          : "."
        : " ";
  const glyphColor = kind === "prompt" ? sampleGradient(theme.accent, 0.3) : theme.dim;
  if (!caps.color) return `  ${bar} ${glyph} ${buffer}`;
  const content =
    fgOpen(theme.dim, caps) +
    `  ${bar} ` +
    fgOpen(glyphColor, caps) +
    `${glyph} ` +
    fgOpen(FIELD_FG, caps) +
    buffer;
  return fieldRow(caps, columns, content, PREFIX_WIDTH + [...buffer].length);
}

function trailingBackslashes(s: string): number {
  return s.length - s.replace(/\\+$/, "").length;
}

interface KeyEvent {
  name?: string;
  ctrl?: boolean;
  meta?: boolean;
  shift?: boolean;
}

/** Filter slash commands for the interactive `/` menu. */
export function filterSlashCommands(
  commands: SlashCommandSpec[],
  buffer: string,
  defaultMenu?: SlashCommandSpec[],
): SlashCommandSpec[] {
  if (!buffer.startsWith("/")) return [];
  const q = buffer.slice(1).toLowerCase();
  if (q.includes(" ")) return [];
  if (q.length === 0 && defaultMenu) return defaultMenu;
  return commands.filter((c) => c.name.slice(1).toLowerCase().startsWith(q));
}

/**
 * Multiline input in a 3-row shadow box (pad + lines + pad). A `/` opens a
 * filterable command menu below; `\`+Enter adds a continuation line.
 */
function editMessage(caps: Capabilities, opts: MessagePromptOptions): Promise<PromptResult> {
  const stdin = process.stdin;
  const stdout = process.stdout;
  const commands = opts.commands ?? [];
  const defaultMenu = opts.defaultMenu;
  const hint = opts.hint;

  return new Promise<PromptResult>((resolve) => {
    const initial = opts.initialText ?? "";
    const initialLines = initial.length > 0 ? initial.split("\n") : [""];
    const lines: string[] = initialLines;
    let lineIdx = lines.length - 1;
    let col = lines[lineIdx]?.length ?? 0;
    let menuSel = 0;
    let menuTop = 0;
    let painted = false;
    let prevTop = 0;
    let menuCacheKey = "";
    let menuCacheRows: string[] = [];
    let yieldPoll: NodeJS.Timeout | null = null;
    const history = opts.history ?? [];
    let histNavIdx = -1;
    let histDraft = "";
    const pasteStore = opts.pasteStore ?? new Map<string, string>();
    const imageStore = opts.imageStore ?? new Map<string, PromptImage>();

    /** Replace text paste chips with their full stored content. */
    const expandTextPastes = (text: string): string => {
      let out = text;
      for (const [chip, content] of pasteStore) {
        if (out.includes(chip)) out = out.split(chip).join(content);
      }
      return out;
    };

    const insertAtCursor = (text: string) => {
      const chars = [...text];
      const buf = [...current()];
      buf.splice(col, 0, ...chars);
      setCurrent(buf.join(""));
      col += chars.length;
      resetHistNav();
      menuSel = 0;
      draw();
    };

    const insertCollapsedTextPaste = (raw: string) => {
      const seq = pasteStore.size + 1;
      const chip = pasteChip(seq, raw, caps);
      pasteStore.set(chip, raw);
      insertAtCursor(chip);
    };

    const insertRawText = (raw: string) => {
      const normalized = normalizePasteText(raw);
      if (!normalized.trim()) return;
      if (shouldCollapsePaste(normalized)) {
        insertCollapsedTextPaste(normalized);
        return;
      }
      const clean = normalized.replace(/\n+/g, " ");
      if (clean.length > 0) insertAtCursor(clean);
    };

    // Bracketed-paste buffering: while the terminal is streaming a paste,
    // every keypress (including the `return` events readline emits for each
    // embedded newline) is captured here instead of editing the buffer.
    let pasting = false;
    let pasteBuf = "";

    const handleClipboardTextPaste = async () => {
      const text = await readClipboardText();
      if (text) insertRawText(text);
    };

    const handleClipboardImagePaste = async () => {
      const img = await readClipboardImage();
      if (!img) return;
      const chip = imageChip(imageStore.size + 1);
      imageStore.set(chip, img);
      insertAtCursor(chip);
    };

    const current = () => lines[lineIdx] ?? "";
    const setCurrent = (s: string) => {
      lines[lineIdx] = s;
    };
    const resetHistNav = () => {
      histNavIdx = -1;
      histDraft = "";
    };
    const applyLineEdit = (text: string, nextCol: number) => {
      setCurrent(text);
      col = nextCol;
      resetHistNav();
      menuSel = 0;
      draw();
    };
    const isBlankInput = (): boolean => lines.every((l) => l.length === 0);

    const normalizeBlankInput = (): void => {
      if (!isBlankInput()) return;
      lines.length = 1;
      lines[0] = "";
      lineIdx = 0;
      col = 0;
    };

    const insertNewline = () => {
      if (isBlankInput()) return;
      if (lineIdx === lines.length - 1 && current().length === 0 && lines[lineIdx - 1]?.length === 0) {
        return;
      }
      lines.splice(lineIdx + 1, 0, "");
      lineIdx++;
      col = 0;
      resetHistNav();
      draw();
    };
    const isNewlineBinding = (name: string | undefined, key: KeyEvent | undefined): boolean =>
      isNewlineShortcut(name, key);

    const menuItems = (): SlashCommandSpec[] =>
      lines.length === 1 ? filterSlashCommands(commands, current(), defaultMenu) : [];

    const buildRows = (): { rows: string[]; cursorRow: number; cursorCol: number } => {
      const columns = columnsOf(caps, opts);
      // Width available for buffer text on a single physical line. Reserving one
      // column keeps the caret off the last cell so the terminal never auto-wraps.
      const width = Math.max(8, columns - PREFIX_WIDTH - 1);
      const rows: string[] = [""];
      // Live working status (planning/reasoning/...) flows just above the box.
      const status = getLiveStatusLine();
      if (status) {
        rows.push(status);
        rows.push("");
      }
      rows.push(padRow(caps, columns));
      const inputStart = rows.length;
      let cursorRow = inputStart;
      let cursorCol = PREFIX_WIDTH + 1;
      for (let i = 0; i < lines.length; i++) {
        const chars = [...lines[i]!];
        // Soft-wrap each logical line into width-sized physical rows so long
        // text flows onto readable continuation lines (like an editor) instead
        // of horizontally scrolling. Each physical row stays under the terminal
        // width, so the redraw cursor math (one logical row per array entry)
        // stays correct.
        const segs: string[][] = [];
        for (let s = 0; s < chars.length; s += width) segs.push(chars.slice(s, s + width));
        if (segs.length === 0) segs.push([]);
        // If the caret sits exactly on a wrap boundary at end of line, add a
        // trailing empty segment to host it on the next physical row.
        const caretSeg = i === lineIdx ? Math.floor(col / width) : -1;
        if (caretSeg >= segs.length) segs.push([]);

        for (let s = 0; s < segs.length; s++) {
          const kind: RowGlyph = i === 0 && s === 0 ? "prompt" : s === 0 ? "cont" : "wrap";
          rows.push(inputRow(caps, columns, segs[s]!.join(""), kind));
          if (i === lineIdx && s === caretSeg) {
            cursorRow = rows.length - 1;
            cursorCol = PREFIX_WIDTH + 1 + (col - caretSeg * width);
          }
        }
      }
      rows.push(padRow(caps, columns));

      const modeFooter = opts.modeFooter
        ? typeof opts.modeFooter === "function"
          ? opts.modeFooter()
          : opts.modeFooter
        : null;
      if (modeFooter) rows.push(modeFooter);

      const items = menuItems();
      if (items.length > 0) {
        if (menuSel >= items.length) menuSel = items.length - 1;
        if (menuSel < 0) menuSel = 0;
        // Scroll the visible window so the selection is always in view.
        if (menuSel < menuTop) menuTop = menuSel;
        if (menuSel >= menuTop + MENU_MAX) menuTop = menuSel - MENU_MAX + 1;
        if (menuTop > Math.max(0, items.length - MENU_MAX)) menuTop = Math.max(0, items.length - MENU_MAX);
        const view = items.slice(menuTop, menuTop + MENU_MAX);
        const hiddenAbove = menuTop;
        const hiddenBelow = Math.max(0, items.length - (menuTop + MENU_MAX));
        const key = `${columns}:${getTheme().name}:${caps.color}:${caps.unicode}:${menuSel}:${menuTop}:${view
          .map((c) => `${c.name}:${c.arg ?? ""}:${c.desc}`)
          .join("|")}:${items.length}`;
        if (key !== menuCacheKey) {
          const rendered: string[] = [""];
          const nameW = Math.max(...view.map((c) => strip(c.name + (c.arg ? ` ${c.arg}` : "")).length));
          if (hiddenAbove > 0) {
            rendered.push(`    ${dim(`\u2191 ${hiddenAbove} more`, caps)}`);
          }
          for (let i = 0; i < view.length; i++) {
            const c = view[i]!;
            const sel = menuTop + i === menuSel;
            const label = c.name + (c.arg ? ` ${c.arg}` : "");
            const arrow = sel ? fg(caps.unicode ? "\u276f" : ">", sampleGradient(getTheme().accent, 0.3), caps) : " ";
            const name = sel
              ? bold(fg(label, sampleGradient(getTheme().accent, 0.2), caps), caps)
              : dim(label, caps);
            const padded = name + " ".repeat(Math.max(0, nameW - strip(label).length));
            rendered.push(`  ${arrow} ${padded}   ${dim(c.desc, caps)}`);
          }
          if (hiddenBelow > 0) {
            rendered.push(`    ${dim(`\u2193 ${hiddenBelow} more`, caps)}`);
          }
          menuCacheKey = key;
          menuCacheRows = rendered;
        }
        rows.push(...menuCacheRows);
      } else if (hint && lines.length === 1 && current() === "") {
        rows.push(typeof hint === "function" ? hint() : hint);
      }

      return { rows, cursorRow, cursorCol };
    };

    const draw = () => {
      if (opts.shouldYield?.()) {
        finish({ text: lines.join("\n"), eof: false, yield: true }, false);
        return;
      }
      if (isInputHeld()) return;
      // A fully-empty buffer must always be a single row so the caret sits
      // inline with the prompt glyph instead of dropping to a phantom line.
      if (lines.length > 1 && isBlankInput()) normalizeBlankInput();
      const { rows, cursorRow, cursorCol } = buildRows();
      let out = "";
      if (painted) out += upBy(prevTop);
      out += "\r" + screen.clearDown;
      out += rows.join("\n");
      out += upBy(rows.length - 1 - cursorRow);
      out += "\r" + cursor.toColumn(cursorCol);
      prevTop = cursorRow;
      painted = true;
      stdout.write(out);
    };

    const refreshBelowOutput = () => {
      painted = false;
      prevTop = 0;
      draw();
    };

    const clearForOutput = () => {
      if (!painted) return;
      stdout.write(upBy(prevTop) + "\r" + screen.clearDown);
      painted = false;
      prevTop = 0;
    };

    const cleanup = () => {
      pasting = false;
      pasteBuf = "";
      unbindResize();
      setInputRenderHooks(null);
      setInputSessionActive(false);
      stdin.removeListener("keypress", onKey);
      if (stdin.isTTY) {
        stdin.setRawMode(false);
        stdout.write("\x1b[?2004l");
      }
      stdin.pause();
      if (yieldPoll) clearInterval(yieldPoll);
    };

    const finish = (result: PromptResult, settle: boolean) => {
      cleanup();
      const columns = columnsOf(caps, opts);
      let out = "";
      if (painted) out += upBy(prevTop);
      out += "\r" + screen.clearDown;
      if (settle) {
        // Echo the committed message with the same soft-wrap as the live box.
        const width = Math.max(8, columns - PREFIX_WIDTH - 1);
        const block = ["", padRow(caps, columns)];
        for (let i = 0; i < lines.length; i++) {
          const chars = [...lines[i]!];
          const segs: string[][] = [];
          for (let s = 0; s < chars.length; s += width) segs.push(chars.slice(s, s + width));
          if (segs.length === 0) segs.push([]);
          for (let s = 0; s < segs.length; s++) {
            const kind: RowGlyph = i === 0 && s === 0 ? "prompt" : s === 0 ? "cont" : "wrap";
            block.push(inputRow(caps, columns, segs[s]!.join(""), kind));
          }
        }
        block.push(padRow(caps, columns));
        out += block.join("\n") + "\n";
      }
      stdout.write(out);
      resolve(result);
    };

    const onKey = (str: string | undefined, key: KeyEvent) => {
      const name = key?.name;

      // Bracketed paste: the terminal brackets pasted content with
      // paste-start/paste-end. readline turns each embedded newline into a
      // `return` keypress, so without this the lines would each be submitted
      // as separate prompts. Buffer the whole paste and insert it as one chunk
      // (collapsing to a chip when it is large / multi-line).
      if (name === "paste-start") {
        pasting = true;
        pasteBuf = "";
        return;
      }
      if (name === "paste-end") {
        pasting = false;
        const raw = pasteBuf;
        pasteBuf = "";
        insertRawText(raw);
        return;
      }
      if (pasting) {
        if (name === "return" || name === "enter" || str === "\r" || str === "\n" || str === "\r\n") {
          pasteBuf += "\n";
        } else if (typeof str === "string" && str.length > 0) {
          pasteBuf += str;
        }
        return;
      }

      const items = menuItems();
      const menuOpen = items.length > 0;

      if (key?.ctrl && name === "c") {
        const hasText = lines.some((l) => l.length > 0);
        if (hasText) {
          lines.length = 1;
          lines[0] = "";
          lineIdx = 0;
          col = 0;
          menuSel = 0;
          draw();
          return;
        }
        const now = Date.now();
        if (now - lastEmptyExitAt < EXIT_WINDOW_MS) {
          lastEmptyExitAt = 0;
          return finish({ text: "", eof: true, sigint: true }, false);
        }
        lastEmptyExitAt = now;
        return finish({ text: "", eof: false, sigintHint: true }, false);
      }
      if (key?.ctrl && name === "d") {
        if (lines.length === 1 && current().length === 0) finish({ text: "", eof: true }, false);
        return;
      }

      if (menuOpen && (name === "up" || name === "down")) {
        menuSel += name === "down" ? 1 : -1;
        const max = items.length - 1;
        if (menuSel < 0) menuSel = max;
        if (menuSel > max) menuSel = 0;
        draw();
        return;
      }
      if (menuOpen && name === "tab") {
        setCurrent(items[menuSel]!.name + " ");
        col = current().length;
        menuSel = 0;
        draw();
        return;
      }
      if (menuOpen && name === "escape") {
        // Dismiss the menu by clearing the slash token.
        setCurrent("");
        col = 0;
        draw();
        return;
      }
      if (menuOpen && (name === "return" || name === "enter")) {
        finish({ text: items[menuSel]!.name, eof: false }, false);
        return;
      }

      if (key?.shift && name === "tab" && opts.onPlanToggle) {
        void Promise.resolve(opts.onPlanToggle()).then(() => draw());
        return;
      }

      if (isNewlineBinding(name, key)) {
        insertNewline();
        return;
      }

      // Ctrl+J sends a literal line-feed in raw mode — reliable across terminals.
      if (key?.ctrl && name === "j") {
        insertNewline();
        return;
      }

      if (name === "return" || name === "enter") {
        const raw = current();
        if (trailingBackslashes(raw) % 2 === 1) {
          setCurrent(raw.slice(0, -1));
          insertNewline();
          return;
        }
        const joined = lines.join("\n");
        if (!joined.trim()) {
          normalizeBlankInput();
          draw();
          return;
        }
        const images = collectImages(joined, imageStore);
        const textOnly = expandTextPastes(stripImageChips(joined));
        if (history.length > 0) pushPromptHistory(history, joined);
        finish({ text: textOnly, images: images.length > 0 ? images : undefined, eof: false }, true);
        lastEmptyExitAt = 0;
        resetHistNav();
        return;
      }

      // macOS Option+Backspace / Cmd+Backspace (often meta) and Windows Ctrl+Backspace.
      if (
        name === "backspace" &&
        (key?.meta || (key?.ctrl && !key?.shift))
      ) {
        const { text, col: nextCol } = deleteWordBefore(current(), col);
        applyLineEdit(text, nextCol);
        return;
      }
      if (key?.ctrl && name === "w") {
        const { text, col: nextCol } = deleteWordBefore(current(), col);
        applyLineEdit(text, nextCol);
        return;
      }
      if (key?.ctrl && name === "u") {
        const { text, col: nextCol } = deleteToLineStart(current(), col);
        applyLineEdit(text, nextCol);
        return;
      }
      if (key?.ctrl && name === "k") {
        const { text, col: nextCol } = deleteToLineEnd(current(), col);
        applyLineEdit(text, nextCol);
        return;
      }
      if (key?.ctrl && name === "l") {
        lines.length = 1;
        lines[0] = "";
        lineIdx = 0;
        col = 0;
        resetHistNav();
        menuSel = 0;
        draw();
        return;
      }

      if (name === "backspace") {
        if (col > 0) {
          const chars = [...current()];
          chars.splice(col - 1, 1);
          setCurrent(chars.join(""));
          col--;
        } else if (lineIdx > 0) {
          const prev = lines[lineIdx - 1]!;
          const rest = current();
          lines.splice(lineIdx, 1);
          lineIdx--;
          setCurrent(prev + rest);
          col = prev.length;
        } else if (lines.length > 1) {
          lines.length = 1;
          lineIdx = 0;
          col = 0;
        }
        normalizeBlankInput();
        resetHistNav();
        menuSel = 0;
        draw();
        return;
      }
      if (name === "delete") {
        const chars = [...current()];
        if (col < chars.length) {
          chars.splice(col, 1);
          setCurrent(chars.join(""));
          resetHistNav();
          draw();
        }
        return;
      }
      if (name === "left") {
        if (col > 0) col--;
        else if (lineIdx > 0) {
          lineIdx--;
          col = current().length;
        }
        draw();
        return;
      }
      if (name === "right") {
        if (col < current().length) col++;
        else if (lineIdx < lines.length - 1) {
          lineIdx++;
          col = 0;
        }
        draw();
        return;
      }

      const canBrowseHistory = !menuOpen && lines.length === 1 && history.length > 0;
      if (name === "up" && canBrowseHistory) {
        if (histNavIdx < 0) {
          histDraft = lines.join("\n");
          histNavIdx = history.length - 1;
        } else if (histNavIdx > 0) {
          histNavIdx--;
        }
        const entry = history[histNavIdx];
        if (entry !== undefined) {
          lines.length = 1;
          lines[0] = entry;
          lineIdx = 0;
          col = entry.length;
        }
        draw();
        return;
      }
      if (name === "down" && canBrowseHistory && histNavIdx >= 0) {
        if (histNavIdx < history.length - 1) {
          histNavIdx++;
          const entry = history[histNavIdx]!;
          lines[0] = entry;
          col = entry.length;
        } else {
          histNavIdx = -1;
          lines[0] = histDraft;
          col = histDraft.length;
        }
        draw();
        return;
      }

      if (name === "up" && lineIdx > 0) {
        lineIdx--;
        col = Math.min(col, current().length);
        draw();
        return;
      }
      if (name === "down" && lineIdx < lines.length - 1) {
        lineIdx++;
        col = Math.min(col, current().length);
        draw();
        return;
      }
      if (name === "home" || (key?.ctrl && name === "a")) {
        col = 0;
        draw();
        return;
      }
      if (name === "end" || (key?.ctrl && name === "e")) {
        col = current().length;
        draw();
        return;
      }

      if (isPasteTextShortcut(name, key)) {
        void handleClipboardTextPaste();
        return;
      }

      if (isPasteImageShortcut(name, key) || (str === "\x16" && key?.ctrl)) {
        void handleClipboardImagePaste();
        return;
      }

      if (str && !key?.ctrl && !key?.meta) {
        // A lone newline that slipped past the return handler: treat as a
        // continuation line, but never grow an already-empty buffer.
        if (str === "\n" || str === "\r" || str === "\r\n") {
          if (isBlankInput()) return;
          insertNewline();
          return;
        }

        // A multi-character chunk that arrives in one event is an unbracketed
        // paste (terminals without bracketed-paste support). Route it through
        // the same collapse logic as a bracketed paste.
        if ([...str].length > 1) {
          insertRawText(str);
          return;
        }

        const clean = str.replace(/[\u0000-\u001f]/g, "");
        if (clean.length === 0) return;
        const chars = [...current()];
        chars.splice(col, 0, ...[...clean]);
        setCurrent(chars.join(""));
        col += [...clean].length;
        resetHistNav();
        menuSel = 0;
        draw();
      }
    };

    const unbindResize = bindResize(stdout, () => {
      if (isInputHeld()) return;
      // The terminal has already reflowed the old box to the new width, so the
      // relative redraw in draw() can't trust prevTop. Wipe the whole previous
      // block (rows above the caret included) and repaint from a clean slate.
      if (painted) stdout.write(upBy(prevTop) + "\r" + screen.clearDown);
      painted = false;
      prevTop = 0;
      menuCacheKey = "";
      draw();
    });

    emitKeypressEvents(stdin);
    if (stdin.isTTY) {
      stdin.setRawMode(true);
      stdout.write("\x1b[?2004h");
    }
    stdin.resume();
    stdin.on("keypress", onKey);
    setInputSessionActive(true);
    setInputRenderHooks({ clear: clearForOutput, refresh: refreshBelowOutput });
    if (opts.shouldYield) {
      let lastStatusSig = "";
      yieldPoll = setInterval(() => {
        if (opts.shouldYield?.()) {
          finish({ text: lines.join("\n"), eof: false, yield: true }, false);
          return;
        }
        if (isInputHeld()) return;
        // Only repaint when the live status actually changed, so an idle prompt
        // never flickers but the working animation stays smooth.
        const sig = getLiveStatusLine() ?? "";
        if (sig !== lastStatusSig) {
          lastStatusSig = sig;
          draw();
        }
      }, 90);
      if (typeof yieldPoll.unref === "function") yieldPoll.unref();
    }
    draw();
  });
}

/** Fallback for non-interactive input: read one line with no shadow UI. */
async function readPlain(caps: Capabilities): Promise<PromptResult> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const bar = caps.unicode ? "\u2502" : "|";
  try {
    const text = await rl.question(`  ${bar} > `);
    return { text, eof: false };
  } catch {
    return { text: "", eof: true };
  } finally {
    rl.close();
  }
}

/** Read a multiline message inside a 3-row shadow box. */
export async function readMessage(opts: MessagePromptOptions): Promise<PromptResult> {
  const { caps } = opts;
  if (!caps.tty) return readPlain(caps);
  return editMessage(caps, opts);
}

export interface PickItem {
  label: string;
  hint?: string;
  value: string;
}

export interface PickOptions {
  caps: Capabilities;
  title: string;
  items: PickItem[];
  /** Right-aligned status shown beside the title. */
  status?: string;
  columns?: number;
  visible?: number;
}

/**
 * A filterable, arrow-navigable list picker. Returns the chosen value, or null
 * if the user cancels (Esc / Ctrl-C).
 */
export function pickFromList(opts: PickOptions): Promise<string | null> {
  const { caps } = opts;
  const stdin = process.stdin;
  const stdout = process.stdout;
  const visible = opts.visible ?? 5;

  if (!caps.tty) return Promise.resolve(opts.items[0]?.value ?? null);

  return new Promise<string | null>((resolve) => {
    let filter = "";
    let sel = 0;
    let top = 0;
    let painted = false;
    let prevHeight = 0;

    const matches = (): PickItem[] => {
      const q = filter.toLowerCase();
      return q ? opts.items.filter((it) => it.label.toLowerCase().includes(q)) : opts.items;
    };

    const columns = () => columnsOf(caps, opts);

    const buildRows = (): string[] => {
      const items = matches();
      if (sel >= items.length) sel = Math.max(0, items.length - 1);
      if (sel < top) top = sel;
      if (sel >= top + visible) top = sel - visible + 1;

      const cols = columns();
      const rows: string[] = [""];
      const title = bold(gradientText(opts.title, caps), caps);
      if (opts.status) {
        const left = `  ${title}`;
        const pad = Math.max(1, cols - strip(left).length - strip(opts.status).length - 2);
        rows.push(left + " ".repeat(pad) + dim(opts.status, caps));
      } else {
        rows.push(`  ${title}`);
      }
      rows.push("");
      rows.push(`  ${dim("Filter:", caps)} ${filter}${fg("\u2588", sampleGradient(getTheme().accent, 0.4), caps)}`);
      rows.push("");

      const view = items.slice(top, top + visible);
      // Cap label padding to the visible window (not all items) so a large
      // catalog doesn't push hints off-screen, and leave room for the hint.
      const maxLabel = Math.max(0, ...view.map((it) => it.label.length));
      const labelW = Math.min(maxLabel, Math.max(12, cols - 28));
      if (view.length === 0) {
        rows.push(`    ${dim("no matches", caps)}`);
      }
      for (let i = 0; i < view.length; i++) {
        const it = view[i]!;
        const isSel = top + i === sel;
        const arrow = isSel ? fg(caps.unicode ? "\u276f" : ">", sampleGradient(getTheme().accent, 0.4), caps) : " ";
        const label = isSel ? fg(it.label, getTheme().ok, caps) : it.label;
        const padded = label + " ".repeat(Math.max(0, labelW - it.label.length));
        const hintText = it.hint ? `   ${dim(it.hint, caps)}` : "";
        rows.push(`  ${arrow} ${padded}${hintText}`);
      }

      rows.push("");
      const viewEnd = Math.min(top + visible, items.length);
      const hiddenBelow = items.length - viewEnd;
      let range = items.length > 0 ? `${top + 1}\u2013${viewEnd} of ${items.length}` : "0";
      if (hiddenBelow > 0) range += `  \u00b7  \u2026 ${hiddenBelow} more`;
      rows.push(`  ${dim(range, caps)}`);
      rows.push(`  ${dim("type to filter \u00b7 \u2191\u2193 move \u00b7 enter select \u00b7 esc cancel", caps)}`);
      // Clip every row to the terminal width: wrapped lines would desync the
      // in-place redraw math (upBy counts logical rows, not screen lines).
      return rows.map((row) => clipStyled(row, cols - 1));
    };

    const draw = () => {
      const rows = buildRows();
      let out = "";
      if (painted) out += upBy(prevHeight - 1);
      out += "\r" + screen.clearDown;
      out += rows.join("\n");
      prevHeight = rows.length;
      painted = true;
      // Park the cursor on the filter line end is unnecessary; keep at bottom.
      stdout.write(out);
    };

    const cleanup = () => {
      unbindResize();
      stdin.removeListener("keypress", onKey);
      if (stdin.isTTY) stdin.setRawMode(false);
      stdin.pause();
    };

    const finish = (value: string | null) => {
      cleanup();
      let out = "";
      if (painted) out += upBy(prevHeight - 1);
      out += "\r" + screen.clearDown;
      stdout.write(out);
      resolve(value);
    };

    const onKey = (str: string | undefined, key: KeyEvent) => {
      const name = key?.name;
      const items = matches();

      if ((key?.ctrl && name === "c") || name === "escape") return finish(null);
      if (name === "return" || name === "enter") {
        return finish(items[sel]?.value ?? null);
      }
      if (name === "up") {
        sel = sel <= 0 ? Math.max(0, items.length - 1) : sel - 1;
        draw();
        return;
      }
      if (name === "down") {
        sel = sel >= items.length - 1 ? 0 : sel + 1;
        draw();
        return;
      }
      if (name === "pageup") {
        sel = Math.max(0, sel - visible);
        draw();
        return;
      }
      if (name === "pagedown") {
        sel = Math.min(items.length - 1, sel + visible);
        draw();
        return;
      }
      if (name === "home") {
        sel = 0;
        draw();
        return;
      }
      if (name === "end") {
        sel = Math.max(0, items.length - 1);
        draw();
        return;
      }
      if (name === "backspace") {
        filter = filter.slice(0, -1);
        sel = 0;
        top = 0;
        draw();
        return;
      }
      if (str && !key?.ctrl && !key?.meta && !/[\u0000-\u001f]/.test(str)) {
        filter += str;
        sel = 0;
        top = 0;
        draw();
      }
    };

    const unbindResize = bindResize(stdout, () => {
      draw();
    });

    emitKeypressEvents(stdin);
    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.resume();
    stdin.on("keypress", onKey);
    draw();
  });
}

export interface ChoicePickOptions {
  caps: Capabilities;
  title: string;
  subtitle?: string;
  items: PickItem[];
  columns?: number;
  defaultIndex?: number;
}

/** Simple arrow-navigable choice picker (no filter). Returns value or null on cancel. */
export function pickChoice(opts: ChoicePickOptions): Promise<string | null> {
  const { caps } = opts;
  const stdin = process.stdin;
  const stdout = process.stdout;

  if (!caps.tty) return Promise.resolve(null);

  return new Promise<string | null>((resolve) => {
    let sel = opts.defaultIndex ?? 0;
    let painted = false;
    let prevHeight = 0;
    const items = opts.items;
    const prevRaw = stdin.isRaw ?? false;

    const buildRows = (): string[] => {
      if (sel >= items.length) sel = Math.max(0, items.length - 1);
      if (sel < 0) sel = 0;
      const cols = columnsOf(caps, opts);

      const rows: string[] = [""];
      rows.push(`  ${bold(gradientText(opts.title, caps), caps)}`);
      if (opts.subtitle) rows.push(`  ${dim(opts.subtitle, caps)}`);
      rows.push("");

      const labelW = Math.max(0, ...items.map((it) => it.label.length));
      for (let i = 0; i < items.length; i++) {
        const it = items[i]!;
        const isSel = i === sel;
        const arrow = isSel ? fg(caps.unicode ? "\u276f" : ">", sampleGradient(getTheme().accent, 0.4), caps) : " ";
        const label = isSel ? fg(it.label, getTheme().ok, caps) : it.label;
        const padded = label + " ".repeat(Math.max(0, labelW - it.label.length));
        const hintText = it.hint ? `   ${dim(it.hint, caps)}` : "";
        rows.push(`  ${arrow} ${padded}${hintText}`);
      }

      rows.push("");
      rows.push(`  ${dim("\u2191\u2193 move \u00b7 enter select \u00b7 esc cancel", caps)}`);
      return rows.map((row) => clipStyled(row, cols - 1));
    };

    const draw = () => {
      const rows = buildRows();
      let out = "";
      if (painted) out += upBy(prevHeight - 1);
      out += "\r" + screen.clearDown;
      out += rows.join("\n");
      prevHeight = rows.length;
      painted = true;
      stdout.write(out);
    };

    const cleanup = () => {
      unbindResize();
      stdin.removeListener("keypress", onKey);
      // Restore whatever state we found stdin in. When a turn-input guard is
      // active (raw mode held during the agent's turn) this keeps it alive so
      // a mid-turn approval does not re-enable terminal echo.
      if (stdin.isTTY) stdin.setRawMode(prevRaw);
      if (!prevRaw) stdin.pause();
    };

    const finish = (value: string | null) => {
      cleanup();
      let out = "";
      if (painted) out += upBy(prevHeight - 1);
      out += "\r" + screen.clearDown;
      stdout.write(out);
      resolve(value);
    };

    const onKey = (str: string | undefined, key: KeyEvent) => {
      const name = key?.name;

      if ((key?.ctrl && name === "c") || name === "escape") return finish(null);
      if (name === "return" || name === "enter") return finish(items[sel]?.value ?? null);
      if (name === "up") {
        sel = sel <= 0 ? items.length - 1 : sel - 1;
        draw();
        return;
      }
      if (name === "down") {
        sel = sel >= items.length - 1 ? 0 : sel + 1;
        draw();
        return;
      }
      if (str && !key?.ctrl && !key?.meta) {
        const ch = str.toLowerCase();
        if (ch === "y") return finish("allow");
        if (ch === "n") return finish("decline");
      }
    };

    const unbindResize = bindResize(stdout, () => {
      draw();
    });

    emitKeypressEvents(stdin);
    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.resume();
    stdin.on("keypress", onKey);
    draw();
  });
}

export interface ConfirmPickOptions {
  caps: Capabilities;
  title: string;
  detail?: string;
  columns?: number;
}

/** Allow / Decline picker for tool approvals. */
export function pickConfirm(opts: ConfirmPickOptions): Promise<boolean> {
  return pickChoice({
    caps: opts.caps,
    title: opts.title,
    subtitle: opts.detail,
    columns: opts.columns,
    defaultIndex: 0,
    items: [
      { label: "Allow", hint: "proceed with this action", value: "allow" },
      { label: "Decline", hint: "skip this action", value: "decline" },
    ],
  }).then((v) => v === "allow");
}
