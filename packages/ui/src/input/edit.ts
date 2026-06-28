/** Delete the word before the cursor (readline-style). */
export function deleteWordBefore(line: string, col: number): { text: string; col: number } {
  if (col <= 0) return { text: line, col: 0 };
  const chars = [...line];
  let end = col;
  let i = col - 1;
  while (i >= 0 && /\s/.test(chars[i]!)) i--;
  if (i < 0) return { text: line, col: 0 };
  while (i > 0 && !/\s/.test(chars[i - 1]!)) i--;
  chars.splice(i, end - i);
  return { text: chars.join(""), col: i };
}

/** Delete from cursor to the start of the line. */
export function deleteToLineStart(line: string, col: number): { text: string; col: number } {
  if (col <= 0) return { text: line, col: 0 };
  return { text: line.slice(col), col: 0 };
}

/** Delete from cursor to the end of the line. */
export function deleteToLineEnd(line: string, col: number): { text: string; col: number } {
  return { text: line.slice(0, col), col };
}

/** Append a prompt to history, skipping consecutive duplicates. */
export function pushPromptHistory(history: string[], entry: string, max = 200): void {
  const trimmed = entry.trim();
  if (!trimmed) return;
  if (history[history.length - 1] === entry) return;
  history.push(entry);
  while (history.length > max) history.shift();
}
