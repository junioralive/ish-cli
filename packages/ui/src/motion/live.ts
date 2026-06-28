import { cursor, line as lineCtl } from "../core/ansi.js";
import type { Capabilities } from "../core/capabilities.js";
import { isInputSessionActive } from "../input/session.js";

export type RenderFn = (elapsedMs: number, frame: number) => string | string[];

/**
 * Owns a single self-redrawing region (one or more lines) driven by a frame
 * timer. Falls back to a one-shot static print when motion is disabled.
 */
export class Live {
  private timer: NodeJS.Timeout | null = null;
  private render: RenderFn;
  private start = 0;
  private frame = 0;
  private height = 0;
  private active = false;

  constructor(
    private readonly caps: Capabilities,
    private readonly stream: NodeJS.WriteStream = process.stdout,
    private readonly intervalMs = 70,
  ) {
    this.render = () => "";
  }

  begin(render: RenderFn): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.render = render;
    this.start = Date.now();
    this.frame = 0;
    this.active = true;

    if (!this.caps.motion) {
      // Static mode: don't animate. Only the settled frame (passed to end())
      // is printed, keeping piped/CI logs clean.
      return;
    }

    if (isInputSessionActive()) return;

    this.stream.write(cursor.hide);
    this.draw();
    this.timer = setInterval(() => this.draw(), this.intervalMs);
    if (typeof this.timer.unref === "function") this.timer.unref();
  }

  /** Swap the render function without resetting the elapsed clock. */
  set(render: RenderFn): void {
    this.render = render;
    // In static mode we intentionally render nothing on update; the final
    // settled frame is emitted by end().
  }

  private draw(): void {
    if (!this.active || isInputSessionActive()) return;
    const out = this.toLines(this.render(Date.now() - this.start, this.frame++));
    this.writeFrame(out, true);
  }

  private toLines(out: string | string[]): string[] {
    return Array.isArray(out) ? out : [out];
  }

  private writeFrame(lines: string[], redraw: boolean): void {
    if (this.caps.motion && redraw && this.height > 0) {
      // Move back up to the top of the previous frame and clear downward.
      let buf = "";
      for (let i = 0; i < this.height; i++) {
        buf += lineCtl.reset;
        if (i < this.height - 1) buf += cursor.up(1);
      }
      this.stream.write(buf);
    } else if (this.caps.motion && redraw) {
      this.stream.write(lineCtl.reset);
    }
    this.stream.write(lines.join("\n"));
    this.height = lines.length;
  }

  /** Pause live redraw while the input bar is visible. */
  pause(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.caps.motion) this.stream.write(cursor.show);
  }

  /** Resume live redraw after the input bar closes. */
  resume(): void {
    if (!this.active || this.timer || !this.caps.motion || isInputSessionActive()) return;
    this.stream.write(cursor.hide);
    this.draw();
    this.timer = setInterval(() => this.draw(), this.intervalMs);
    if (typeof this.timer.unref === "function") this.timer.unref();
  }

  /** Stop animating and leave a final settled frame on screen. */
  end(final?: string | string[]): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (!this.active) {
      if (final !== undefined) this.stream.write(`${this.toLines(final).join("\n")}\n`);
      return;
    }
    this.active = false;
    const lines = final !== undefined ? this.toLines(final) : null;
    if (this.caps.motion) {
      let wrote = false;
      if (lines) {
        this.writeFrame(lines, true);
        wrote = true;
      } else if (this.height > 0) {
        let buf = "";
        for (let i = 0; i < this.height; i++) {
          buf += lineCtl.reset;
          if (i < this.height - 1) buf += cursor.up(1);
        }
        this.stream.write(buf);
        wrote = true;
      }
      this.stream.write(cursor.show + (wrote ? "\n" : ""));
    } else if (lines) {
      // Static mode: emit only the settled frame, nothing for a bare stop().
      this.stream.write(`${lines.join("\n")}\n`);
    }
    this.height = 0;
  }
}
