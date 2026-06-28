import type { Capabilities } from "../core/capabilities.js";
import { formatInlineCode, renderCodeBlock } from "./codeblock.js";
import { dim, fg, sampleGradient } from "../core/color.js";
import { getTheme } from "../core/theme.js";
import { holdInput, releaseInput } from "../input/session.js";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Reveals assistant text with a soft gradient gutter, highlighted code blocks,
 * and inline `code` styling. Provider chunks are pushed as they arrive.
 */
export class StreamReveal {
  private started = false;
  private buffer = "";
  private mode: "text" | "fence" = "text";
  private fenceLang = "";
  private fenceBody = "";
  private gutterCache = "";
  private gutterKey = "";

  constructor(
    private readonly caps: Capabilities,
    private readonly stream: NodeJS.WriteStream = process.stdout,
  ) {}

  private columns(): number {
    return this.stream.columns ?? this.caps.columns ?? 80;
  }

  private gutter(): string {
    const key = `${getTheme().name}:${this.caps.unicode}:${this.caps.color}`;
    if (this.gutterKey === key) return this.gutterCache;
    const bar = this.caps.unicode ? "\u258f" : "|";
    this.gutterKey = key;
    this.gutterCache = `${fg(bar, sampleGradient(getTheme().accent, 0.15), this.caps)} `;
    return this.gutterCache;
  }

  private ensureStart(): void {
    if (this.started) return;
    // Hold the input bar down so streamed text flows above it cleanly.
    holdInput();
    this.started = true;
    this.stream.write(`\n${this.gutter()}`);
  }

  private writeProse(text: string): void {
    if (!text) return;
    this.ensureStart();
    const formatted = formatInlineCode(text, this.caps);
    this.stream.write(formatted.replace(/\n/g, `\n${this.gutter()}`));
  }

  /** Emit only complete lines so partial `**` / `` ` `` markers are not printed raw mid-stream. */
  private flushCompleteLines(): void {
    const nl = this.buffer.lastIndexOf("\n");
    if (nl === -1) return;
    const complete = this.buffer.slice(0, nl + 1);
    this.buffer = this.buffer.slice(nl + 1);
    this.writeProse(complete);
  }

  private writeCodeBlock(lang: string, code: string): void {
    if (!code && !lang) return;
    this.ensureStart();
    this.stream.write(renderCodeBlock(lang, code, this.caps, this.columns()));
    this.stream.write(this.gutter());
  }

  private drain(): void {
    while (true) {
      if (this.mode === "text") {
        const idx = this.buffer.indexOf("```");
        if (idx === -1) {
          this.flushCompleteLines();
          return;
        }
        const before = this.buffer.slice(0, idx);
        this.buffer = this.buffer.slice(idx + 3);
        if (before) this.writeProse(before);
        this.mode = "fence";
        this.fenceLang = "";
        this.fenceBody = "";

        const nl = this.buffer.indexOf("\n");
        if (nl === -1) return;
        this.fenceLang = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        continue;
      }

      const end = this.buffer.indexOf("```");
      if (end === -1) {
        this.fenceBody += this.buffer;
        this.buffer = "";
        return;
      }
      this.fenceBody += this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 3);
      if (this.buffer.startsWith("\r\n")) this.buffer = this.buffer.slice(2);
      else if (this.buffer.startsWith("\n")) this.buffer = this.buffer.slice(1);

      this.writeCodeBlock(this.fenceLang, this.fenceBody);
      this.mode = "text";
      this.fenceLang = "";
      this.fenceBody = "";
    }
  }

  /** Write a chunk, rendering complete prose and code blocks as they arrive. */
  push(chunk: string): void {
    this.buffer += chunk;
    this.drain();
  }

  /** Type a full string out character-by-character (used for demos). */
  async type(text: string, cps = 220): Promise<void> {
    if (!this.caps.motion) {
      this.push(text);
      this.end();
      return;
    }
    for (const ch of text) {
      this.push(ch);
      if (ch !== " ") await sleep(1000 / cps);
    }
    this.end();
  }

  end(): void {
    if (this.mode === "fence") {
      this.writeCodeBlock(this.fenceLang, this.fenceBody + this.buffer);
      this.buffer = "";
      this.mode = "text";
    } else if (this.buffer) {
      this.writeProse(this.buffer);
      this.buffer = "";
    }
    if (this.started) {
      this.stream.write(`\n${dim("", this.caps)}\n`);
      this.started = false;
      releaseInput();
    }
  }
}
