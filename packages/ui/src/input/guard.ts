import { emitKeypressEvents } from "node:readline";

interface KeyEvent {
  name?: string;
  ctrl?: boolean;
}

/**
 * While the agent is working there is no editable prompt on screen, but the
 * terminal is still in canonical mode and would echo any keys the user presses.
 * Those stray characters (and the newlines from Enter) scroll the terminal and
 * corrupt the live spinner's in-place redraw. This holds stdin in raw mode and
 * silently swallows keystrokes for the duration of a turn, except Ctrl+C which
 * triggers `onInterrupt`. Returns a `stop()` that restores the prior state.
 */
export function captureInterrupts(onInterrupt: () => void): () => void {
  const stdin = process.stdin;
  if (!stdin.isTTY) return () => {};

  emitKeypressEvents(stdin);
  const prevRaw = stdin.isRaw ?? false;
  stdin.setRawMode(true);
  stdin.resume();

  const onKey = (_str: string | undefined, key: KeyEvent | undefined): void => {
    if (key?.ctrl && key.name === "c") onInterrupt();
    // Every other key is intentionally swallowed (no echo, no action).
  };
  stdin.on("keypress", onKey);

  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    stdin.removeListener("keypress", onKey);
    if (stdin.isTTY) stdin.setRawMode(prevRaw);
    if (!prevRaw) stdin.pause();
  };
}
