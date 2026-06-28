/** Reusable animation frame sets, each with a unicode and ascii variant. */
export interface FrameSet {
  unicode: string[];
  ascii: string[];
  interval: number;
}

export const spinnerDots: FrameSet = {
  unicode: ["\u280b", "\u2819", "\u2839", "\u2838", "\u283c", "\u2834", "\u2826", "\u2827", "\u2807", "\u280f"],
  ascii: ["-", "\\", "|", "/"],
  interval: 80,
};

/** A short braille "pulse" wave used behind the thinking shimmer. */
export const pulseWave: FrameSet = {
  unicode: ["\u2801", "\u2809", "\u2819", "\u281b", "\u281e", "\u2836", "\u2826", "\u2824", "\u2820", "\u2800"],
  ascii: [".", "o", "O", "o", "."],
  interval: 90,
};

/** Vertical block ramp for fill/scan bars. */
export const blockRamp = {
  unicode: [" ", "\u258f", "\u258e", "\u258d", "\u258c", "\u258b", "\u258a", "\u2589", "\u2588"],
  ascii: [" ", ".", ":", "-", "=", "#", "#", "#", "#"],
};

/** Expanding radar dots for search animations. */
export const radar: FrameSet = {
  unicode: ["\u00b7  ", "\u2022\u00b7 ", "\u25cf\u2022\u00b7", " \u25cf\u2022", "  \u25cf", "   "],
  ascii: [".  ", ".. ", "...", " ..", "  .", "   "],
  interval: 110,
};

export function pickFrames(set: FrameSet, unicode: boolean): string[] {
  return unicode ? set.unicode : set.ascii;
}
