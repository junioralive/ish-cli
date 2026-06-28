/** True while the bottom input bar owns the terminal - motion must not redraw over it. */
let inputSessionActive = false;
/**
 * True for the whole interactive REPL. The input bar is re-created between
 * prompts, so `inputSessionActive` blinks off for an instant on each submit;
 * motion uses this steadier flag to decide whether to publish its animation
 * above the bar instead of drawing to stdout.
 */
let interactiveMode = false;
const pauseHooks = new Set<() => void>();
const resumeHooks = new Set<() => void>();
let clearHook: (() => void) | null = null;
let refreshHook: (() => void) | null = null;

/** When > 0, output is being written above the bar; the bar must not redraw. */
let holdDepth = 0;

/** Live status line (e.g. planning/reasoning spinner) shown above the input box. */
let statusProvider: (() => string | null) | null = null;

export function isInputSessionActive(): boolean {
  return inputSessionActive;
}

export function setInteractiveMode(active: boolean): void {
  interactiveMode = active;
}

export function isInteractiveMode(): boolean {
  return interactiveMode;
}

export function setInputSessionActive(active: boolean): void {
  if (inputSessionActive === active) return;
  inputSessionActive = active;
  if (active) {
    for (const hook of pauseHooks) hook();
  } else {
    for (const hook of resumeHooks) hook();
    clearHook = null;
    refreshHook = null;
    // Note: statusProvider and holdDepth are intentionally preserved. A turn may
    // still be running in the background between input prompts; its motion owns
    // the status provider and any output hold until it settles.
  }
}

/** Register clear/redraw callbacks while the input session is active. */
export function setInputRenderHooks(hooks: { clear: () => void; refresh: () => void } | null): void {
  clearHook = hooks?.clear ?? null;
  refreshHook = hooks?.refresh ?? null;
}

/** Publish the live status line shown above the input box (null clears it). */
export function setLiveStatusProvider(provider: (() => string | null) | null): void {
  statusProvider = provider;
}

export function getLiveStatusLine(): string | null {
  return statusProvider ? statusProvider() : null;
}

export function isInputHeld(): boolean {
  return holdDepth > 0;
}

/** Clear the input bar and hold it down so output can be written above it. */
export function holdInput(): void {
  holdDepth++;
  if (holdDepth === 1 && inputSessionActive) clearHook?.();
}

/** Release one hold; when the last is released, redraw the bar below the output. */
export function releaseInput(): void {
  if (holdDepth === 0) return;
  holdDepth--;
  if (holdDepth === 0 && inputSessionActive) refreshHook?.();
}

/** Redraw the input bar below the latest output (no-op while held). */
export function refreshActiveInput(): void {
  if (inputSessionActive && holdDepth === 0) refreshHook?.();
}

export function onInputSessionPause(hook: () => void): () => void {
  pauseHooks.add(hook);
  return () => pauseHooks.delete(hook);
}

export function onInputSessionResume(hook: () => void): () => void {
  resumeHooks.add(hook);
  return () => resumeHooks.delete(hook);
}
