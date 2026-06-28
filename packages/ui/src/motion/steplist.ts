import type { Capabilities } from "../core/capabilities.js";
import { dim, fg, sampleGradient } from "../core/color.js";
import { pickFrames, spinnerDots } from "./frames.js";
import { Live } from "./live.js";
import { getTheme } from "../core/theme.js";

export type StepStatus = "pending" | "running" | "ok" | "fail";

interface Step {
  label: string;
  status: StepStatus;
  note?: string;
}

/**
 * A live multi-line checklist used for verification stages. Each step flips from
 * a spinner to a check or cross as it resolves.
 */
export class StepList {
  private steps: Step[];
  private readonly live: Live;

  constructor(
    labels: string[],
    private readonly caps: Capabilities,
    stream: NodeJS.WriteStream = process.stdout,
  ) {
    this.steps = labels.map((label) => ({ label, status: "pending" }));
    this.live = new Live(caps, stream, 80);
  }

  begin(): void {
    this.live.begin((_e, frame) => this.frames(frame));
  }

  setStatus(index: number, status: StepStatus, note?: string): void {
    const step = this.steps[index];
    if (!step) return;
    step.status = status;
    if (note !== undefined) step.note = note;
    this.live.set((_e, frame) => this.frames(frame));
  }

  end(): void {
    this.live.end(this.frames(0));
  }

  get allOk(): boolean {
    return this.steps.every((s) => s.status === "ok");
  }

  private glyph(status: StepStatus, frame: number): string {
    const u = this.caps.unicode;
    switch (status) {
      case "ok":
        return fg(u ? "\u2714" : "+", sampleGradient(getTheme().accent, 0.35), this.caps);
      case "fail":
        return fg(u ? "\u2718" : "x", getTheme().error, this.caps);
      case "running": {
        const f = pickFrames(spinnerDots, u);
        return fg(f[frame % f.length]!, sampleGradient(getTheme().accent, 0.2), this.caps);
      }
      default:
        return dim(u ? "\u25cb" : "o", this.caps);
    }
  }

  private frames(frame: number): string[] {
    return this.steps.map((s) => {
      const g = this.glyph(s.status, frame);
      const label = s.status === "pending" ? dim(s.label, this.caps) : s.label;
      const note = s.note ? `  ${dim(s.note, this.caps)}` : "";
      return `  ${g} ${label}${note}`;
    });
  }
}
