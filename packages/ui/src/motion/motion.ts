import { truncate, visibleWidth } from "../core/ansi.js";
import type { Capabilities } from "../core/capabilities.js";
import { bold, dim, fg, formatDiffStats, gradientText, sampleGradient } from "../core/color.js";
import { blockRamp, pickFrames, radar, spinnerDots } from "./frames.js";
import { Live } from "./live.js";
import { getTheme } from "../core/theme.js";
import {
  holdInput,
  isInteractiveMode,
  onInputSessionPause,
  onInputSessionResume,
  releaseInput,
  setLiveStatusProvider,
} from "../input/session.js";

export type ActivityKind =
  | "spinner"
  | "thinking"
  | "read"
  | "search"
  | "edit"
  | "bash";

interface ActivityState {
  kind: ActivityKind;
  label: string;
  detail: string;
  count: number;
  total: number;
  adds: number;
  dels: number;
}

const ICONS: Record<ActivityKind, { u: string; a: string }> = {
  spinner: { u: "\u25c7", a: "*" },
  thinking: { u: "\u25c8", a: "*" },
  read: { u: "\u25a4", a: "[" },
  search: { u: "\u25c9", a: "?" },
  edit: { u: "\u270e", a: "~" },
  bash: { u: "\u276f", a: ">" },
};

const THINKING_VERBS = ["thinking", "reasoning", "planning", "considering", "connecting dots"];

function fmtElapsed(ms: number): string {
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.floor(s % 60)}s`;
}

export interface MotionDriverOptions {
  caps: Capabilities;
  stream?: NodeJS.WriteStream;
}

/**
 * The single live status surface for ish. The runtime pushes activity state and
 * the driver renders the matching signature animation, settling to a static
 * line on success or failure.
 */
export class MotionDriver {
  private readonly caps: Capabilities;
  private readonly stream: NodeJS.WriteStream;
  private readonly live: Live;
  private state: ActivityState | null = null;
  private running = false;
  private verbIndex = 0;
  private lastVerbSwitch = 0;
  private clockStart = 0;
  private readonly intervalMs = 70;

  constructor(opts: MotionDriverOptions) {
    this.caps = opts.caps;
    this.stream = opts.stream ?? process.stdout;
    this.live = new Live(this.caps, this.stream, this.intervalMs);
    onInputSessionPause(() => {
      if (this.running) this.live.pause();
    });
    onInputSessionResume(() => {
      if (this.running) this.live.resume();
    });
  }

  /**
   * When the interactive input bar is on screen it owns the bottom of the
   * terminal. In that mode we don't animate to stdout; instead we publish the
   * current frame as a status line the input prompt draws just above its box.
   */
  private get publishMode(): boolean {
    return isInteractiveMode();
  }

  /** Current animation frame as a single line, for the input bar to render. */
  getStatusLine(): string | null {
    if (!this.state) return null;
    const elapsed = Date.now() - this.clockStart;
    const frame = Math.floor(elapsed / this.intervalMs);
    return this.frame(elapsed, frame);
  }

  private icon(kind: ActivityKind): string {
    const g = ICONS[kind];
    return this.caps.unicode ? g.u : g.a;
  }

  /** Begin or switch activity on the single live status row. */
  start(kind: ActivityKind, label: string, detail = ""): void {
    const fresh = !this.running;
    this.state = { kind, label, detail, count: 0, total: 0, adds: 0, dels: 0 };
    if (fresh) {
      this.clockStart = Date.now();
      this.verbIndex = 0;
      this.lastVerbSwitch = 0;
    } else if (kind === "thinking" && label === "thinking") {
      this.verbIndex = 0;
      this.lastVerbSwitch = 0;
    }
    this.running = true;

    if (this.publishMode) {
      // The input bar polls getStatusLine() and renders it above the box.
      setLiveStatusProvider(() => this.getStatusLine());
      return;
    }
    if (fresh) {
      this.live.begin((elapsed, frame) => this.frame(elapsed, frame));
    } else {
      this.live.set((elapsed, frame) => this.frame(elapsed, frame));
    }
  }

  update(
    patch: Partial<Pick<ActivityState, "label" | "detail" | "count" | "total" | "adds" | "dels">>,
  ): void {
    if (!this.state) return;
    this.state = { ...this.state, ...patch };
    if (!this.publishMode) this.live.set((elapsed, frame) => this.frame(elapsed, frame));
  }

  tick(by = 1): void {
    if (!this.state) return;
    this.state.count += by;
  }

  /** Settle the current activity with a success line. */
  succeed(text: string): void {
    const mark = this.caps.unicode ? "\u2714" : "+";
    this.settle(`  ${fg(mark, sampleGradient(getTheme().accent, 0.35), this.caps)} ${text}`);
  }

  /** Settle the current activity with a failure line. */
  fail(text: string): void {
    const mark = this.caps.unicode ? "\u2718" : "x";
    this.settle(`  ${fg(mark, getTheme().error, this.caps)} ${text}`);
  }

  /** Write a permanent settled line, above the input bar when one is active. */
  private settle(line: string): void {
    if (this.publishMode) {
      setLiveStatusProvider(null);
      holdInput();
      this.stream.write(`${line}\n`);
      releaseInput();
    } else {
      this.live.end(line);
    }
    this.state = null;
    this.running = false;
  }

  /** Stop and erase the live status row. */
  stop(): void {
    if (this.publishMode) {
      setLiveStatusProvider(null);
    } else {
      this.live.end();
    }
    this.state = null;
    this.running = false;
  }

  private frame(elapsed: number, frame: number): string {
    const s = this.state;
    if (!s) return "";
    const accent = getTheme().accent;
    const dots = pickFrames(spinnerDots, this.caps.unicode);
    const spin = fg(dots[frame % dots.length]!, sampleGradient(accent, 0.2), this.caps);
    const icon = fg(this.icon(s.kind), sampleGradient(accent, 0), this.caps);
    const time = dim(fmtElapsed(elapsed), this.caps);

    let label = s.label;
    let body = s.detail;

    if (s.kind === "thinking") {
      const fixed = s.label !== "thinking";
      if (!fixed && elapsed - this.lastVerbSwitch > 1300) {
        this.verbIndex = (this.verbIndex + 1) % THINKING_VERBS.length;
        this.lastVerbSwitch = elapsed;
      }
      label = fixed ? s.label : THINKING_VERBS[this.verbIndex]!;
      const wave = this.shimmer(s.detail || "working through the request", frame);
      return `  ${icon} ${bold(gradientText(label, this.caps, getTheme().accent, (frame % 30) / 30), this.caps)}  ${spin}  ${wave}  ${time}`;
    }

    if (s.kind === "read") {
      const bar = this.scanBar(frame, 14);
      const counter = s.total > 0 ? `${Math.min(s.count, s.total)}/${s.total}` : `${s.count}`;
      body = `${dim(s.detail, this.caps)} ${bar} ${dim(`${counter} lines`, this.caps)}`;
      label = "reading";
    } else if (s.kind === "search") {
      const frames = pickFrames(radar, this.caps.unicode);
      const sweep = fg(frames[frame % frames.length]!, sampleGradient(getTheme().accent, 0.5), this.caps);
      body = `${dim(s.detail, this.caps)} ${sweep} ${dim(`${s.count} matches`, this.caps)}`;
      label = "searching";
    } else if (s.kind === "edit") {
      label = "editing";
      body = dim(s.detail, this.caps);
      if (s.adds > 0 || s.dels > 0) body += `  ${formatDiffStats(s.adds, s.dels, this.caps)}`;
    } else if (s.kind === "bash") {
      label = "running";
      body = dim(s.detail, this.caps);
    }

    const head = `  ${icon} ${bold(fg(label, sampleGradient(getTheme().accent, 0.1), this.caps), this.caps)}  ${spin}`;
    const lineStr = body ? `${head}  ${body}  ${time}` : `${head}  ${time}`;
    return truncate(lineStr, Math.max(20, this.caps.columns - 1));
  }

  /** A gradient highlight that travels across static text. */
  private shimmer(text: string, frame: number): string {
    if (!this.caps.color) return text;
    const chars = [...text];
    const head = frame % (chars.length + 8);
    let out = "";
    for (let i = 0; i < chars.length; i++) {
      const dist = Math.abs(i - head);
      if (dist <= 3) {
        out += fg(chars[i]!, sampleGradient(getTheme().accent, (3 - dist) / 3), this.caps);
      } else {
        out += fg(chars[i]!, getTheme().dim, this.caps);
      }
    }
    return out;
  }

  /** A fixed-width bar with a bright block sweeping left to right. */
  private scanBar(frame: number, width: number): string {
    const ramp = this.caps.unicode ? blockRamp.unicode : blockRamp.ascii;
    const full = ramp[ramp.length - 1]!;
    const head = frame % (width + 4);
    let bar = "";
    for (let i = 0; i < width; i++) {
      const dist = head - i;
      if (dist >= 0 && dist < 3) {
        bar += fg(full, sampleGradient(getTheme().accent, i / width), this.caps);
      } else {
        bar += dim(this.caps.unicode ? "\u2500" : "-", this.caps);
      }
    }
    const cap = this.caps.unicode ? "\u2595" : "|";
    return `${dim(this.caps.unicode ? "\u258f" : "|", this.caps)}${bar}${dim(cap, this.caps)}`;
  }
}

export { visibleWidth };
