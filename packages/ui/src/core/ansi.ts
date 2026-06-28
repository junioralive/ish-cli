export const cursor = {
  hide: "\x1b[?25l",
  show: "\x1b[?25h",
  up: (n = 1) => `\x1b[${n}A`,
  down: (n = 1) => `\x1b[${n}B`,
  toColumn: (n = 1) => `\x1b[${n}G`,
  savePosition: "\x1b7",
  restorePosition: "\x1b8",
};

export const line = {
  clear: "\x1b[2K",
  clearToEnd: "\x1b[0K",
  /** Return cursor to column 0 and clear the whole line. */
  reset: "\r\x1b[2K",
};

export const screen = {
  /** Clear from the cursor to the end of the screen. */
  clearDown: "\x1b[0J",
  /** Clear the visible screen and move the cursor home. */
  clear: "\x1b[2J\x1b[H",
};

/** Move the cursor up n rows, emitting nothing for n <= 0. */
export function upBy(n: number): string {
  return n > 0 ? `\x1b[${n}A` : "";
}

/** Visible width of a string, ignoring ANSI escape sequences. */
export function visibleWidth(s: string): number {
  // eslint-disable-next-line no-control-regex
  return [...s.replace(/\x1b\[[0-9;]*m/g, "")].length;
}

/** Truncate to a visible column budget without cutting ANSI sequences mid-way. */
export function truncate(s: string, max: number): string {
  if (visibleWidth(s) <= max) return s;
  let out = "";
  let width = 0;
  let i = 0;
  while (i < s.length && width < max - 1) {
    if (s[i] === "\x1b") {
      const end = s.indexOf("m", i);
      if (end !== -1) {
        out += s.slice(i, end + 1);
        i = end + 1;
        continue;
      }
    }
    out += s[i];
    width++;
    i++;
  }
  return `${out}\u2026`;
}
