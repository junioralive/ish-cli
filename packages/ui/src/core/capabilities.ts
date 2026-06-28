/**
 * Terminal capability detection. Everything the motion system renders is gated
 * on these flags so output degrades cleanly in CI, pipes, and minimal terminals.
 */
export interface Capabilities {
  /** stdout is an interactive terminal. */
  tty: boolean;
  /** Animations are allowed (tty, not disabled, not reduced-motion). */
  motion: boolean;
  /** Color is allowed at all. */
  color: boolean;
  /** 24-bit truecolor gradients are supported. */
  truecolor: boolean;
  /** Unicode (braille/blocks) is safe; otherwise fall back to ASCII. */
  unicode: boolean;
  columns: number;
}

function envFlag(name: string): boolean {
  const v = process.env[name];
  return v !== undefined && v !== "" && v !== "0" && v.toLowerCase() !== "false";
}

export function detectCapabilities(stream: NodeJS.WriteStream = process.stdout): Capabilities {
  const tty = Boolean(stream.isTTY);
  const noColor = envFlag("NO_COLOR");
  const noAnim = envFlag("ISH_NO_ANIM") || envFlag("CI");
  const term = (process.env.TERM ?? "").toLowerCase();
  const colorTerm = (process.env.COLORTERM ?? "").toLowerCase();

  const color = tty && !noColor && term !== "dumb";
  const truecolor = color && (colorTerm.includes("truecolor") || colorTerm.includes("24bit"));
  const unicode =
    !envFlag("ISH_ASCII") &&
    (process.platform !== "win32" || Boolean(process.env.WT_SESSION));

  return {
    tty,
    motion: tty && !noColor && !noAnim,
    color,
    truecolor,
    unicode,
    columns: stream.columns ?? 80,
  };
}
