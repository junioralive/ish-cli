import type { Capabilities } from "agentish-ui";
import { dim, fg, getTheme, pickFrames, sampleGradient, spinnerDots } from "agentish-ui";

const HIDE_CURSOR = "\x1b[?25l";
const SHOW_CURSOR = "\x1b[?25h";
const CLEAR_LINE = "\r\x1b[2K";

/**
 * Run an async task while showing an inline spinner. Falls back to a single
 * static line when motion or TTY is unavailable (pipes, CI). The spinner line
 * is always cleared before returning so callers can print their own result.
 */
export async function withSpinner<T>(
  caps: Capabilities,
  label: string,
  task: () => Promise<T>,
): Promise<T> {
  if (!caps.tty || !caps.motion) {
    process.stdout.write(`\n  ${dim(`${label}\u2026`, caps)}\n`);
    return task();
  }

  const frames = pickFrames(spinnerDots, caps.unicode);
  let i = 0;
  process.stdout.write(`\n${HIDE_CURSOR}`);
  const render = () => {
    const frame = fg(frames[i++ % frames.length]!, sampleGradient(getTheme().accent, 0.4), caps);
    process.stdout.write(`${CLEAR_LINE}  ${frame} ${dim(`${label}\u2026`, caps)}`);
  };
  render();
  const timer = setInterval(render, 80);
  if (typeof timer.unref === "function") timer.unref();

  try {
    return await task();
  } finally {
    clearInterval(timer);
    process.stdout.write(`${CLEAR_LINE}${SHOW_CURSOR}`);
  }
}
