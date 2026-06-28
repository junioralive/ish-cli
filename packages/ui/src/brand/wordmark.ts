/**
 * Figlet-style "ISH" wordmark. This shape is intentionally less abstract than
 * pure block letters so the middle letter reads as a clear S in terminals.
 */
export const ISH_WORDMARK = {
  unicode: [
    "██╗  ███████╗  ██╗  ██╗",
    "██║  ██╔════╝  ██║  ██║",
    "██║  ███████╗  ███████║",
    "██║  ╚════██║  ██╔══██║",
    "██║  ███████║  ██║  ██║",
    "╚═╝  ╚══════╝  ╚═╝  ╚═╝",
  ],
  ascii: [
    "II   SSSSSSS   H   H",
    "II   SS        H   H",
    "II   SSSSSSS   HHHHH",
    "II        SS   H   H",
    "II   SSSSSSS   H   H",
    "--   -------   -   -",
  ],
} as const;

/** Gradient zone per column: 0 = I, 1 = S, 2 = H. */
export function letterZone(col: number, totalWidth: number): number {
  const t = col / Math.max(1, totalWidth - 1);
  if (t < 0.28) return 0;
  if (t < 0.62) return 1;
  return 2;
}

export function pickWordmark(unicode: boolean): readonly string[] {
  return unicode ? ISH_WORDMARK.unicode : ISH_WORDMARK.ascii;
}

export function wordmarkWidth(unicode: boolean): number {
  const rows = pickWordmark(unicode);
  return Math.max(...rows.map((r) => r.length));
}
