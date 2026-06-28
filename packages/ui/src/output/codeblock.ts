import type { Capabilities } from "../core/capabilities.js";
import { RESET, bgOpen, bold, fgOpen, sampleGradient, type RGB } from "../core/color.js";
import { getTheme } from "../core/theme.js";

/** Slightly lighter than the input field - code panel background. */
const CODE_BG: RGB = { r: 22, g: 25, b: 38 };
const CODE_FG: RGB = { r: 210, g: 215, b: 230 };
const KW: RGB = { r: 180, g: 130, b: 255 };
const STR: RGB = { r: 120, g: 220, b: 160 };
const NUM: RGB = { r: 255, g: 180, b: 120 };
const CMNT: RGB = { r: 100, g: 110, b: 130 };
const FN: RGB = { r: 120, g: 190, b: 255 };
const OP: RGB = { r: 180, g: 190, b: 210 };

const PY_KW =
  /\b(and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|print|raise|return|try|while|with|yield|True|False|None)\b/g;
const JS_KW =
  /\b(async|await|break|case|catch|class|const|continue|default|delete|do|else|export|extends|false|finally|for|function|if|import|in|instanceof|let|new|null|return|super|switch|this|throw|true|try|typeof|undefined|var|void|while|yield)\b/g;
const SH_KW = /\b(if|then|else|fi|for|do|done|case|esac|function|return|in|export|source)\b/g;
const CODE_BLOCK_CACHE_LIMIT = 48;
const codeBlockCache = new Map<string, string>();

// Use a non-resetting color open so the panel background survives the line.
function paint(text: string, color: RGB, caps: Capabilities): string {
  return fgOpen(color, caps) + text;
}

function highlightPattern(
  line: string,
  caps: Capabilities,
  patterns: Array<{ re: RegExp; color: RGB }>,
): string {
  if (!caps.color) return line;
  type Span = { start: number; end: number; color: RGB; text: string };
  const spans: Span[] = [];
  for (const { re, color } of patterns) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      spans.push({ start: m.index, end: m.index + m[0].length, color, text: m[0] });
    }
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  const used: Span[] = [];
  for (const s of spans) {
    if (used.some((u) => s.start < u.end && s.end > u.start)) continue;
    used.push(s);
  }
  used.sort((a, b) => a.start - b.start);
  let out = "";
  let i = 0;
  for (const s of used) {
    if (s.start > i) out += paint(line.slice(i, s.start), CODE_FG, caps);
    out += paint(s.text, s.color, caps);
    i = s.end;
  }
  if (i < line.length) out += paint(line.slice(i), CODE_FG, caps);
  return out || paint(line, CODE_FG, caps);
}

function highlightPython(line: string, caps: Capabilities): string {
  return highlightPattern(line, caps, [
    { re: /#.*$/, color: CMNT },
    { re: /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|f"(?:\\.|[^"\\])*"|f'(?:\\.|[^'\\])*'/g, color: STR },
    { re: /\b\d+(?:\.\d+)?\b/g, color: NUM },
    { re: PY_KW, color: KW },
    { re: /\b([A-Za-z_]\w*)\s*(?=\()/g, color: FN },
  ]);
}

function highlightBash(line: string, caps: Capabilities): string {
  return highlightPattern(line, caps, [
    { re: /#.*$/, color: CMNT },
    { re: /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, color: STR },
    { re: /\$\{[^}]+\}|\$\w+|\$\(/g, color: NUM },
    { re: /^(?:sudo|cd|ls|cat|echo|export|python3?|npm|node|git|curl|mkdir|rm|cp|mv|chmod|grep|ish)\b/g, color: FN },
    { re: SH_KW, color: KW },
  ]);
}

function highlightJs(line: string, caps: Capabilities): string {
  return highlightPattern(line, caps, [
    { re: /\/\/.*$|\/\*.*?\*\//g, color: CMNT },
    { re: /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, color: STR },
    { re: /\b\d+(?:\.\d+)?\b/g, color: NUM },
    { re: JS_KW, color: KW },
    { re: /\b([A-Za-z_$]\w*)\s*(?=\()/g, color: FN },
  ]);
}

function highlightJson(line: string, caps: Capabilities): string {
  return highlightPattern(line, caps, [
    { re: /"(?:\\.|[^"\\])*"(?=\s*:)/g, color: KW },
    { re: /"(?:\\.|[^"\\])*"/g, color: STR },
    { re: /\b(true|false|null)\b/g, color: FN },
    { re: /\b-?\d+(?:\.\d+)?\b/g, color: NUM },
  ]);
}

function highlightLine(lang: string, line: string, caps: Capabilities): string {
  const l = lang.toLowerCase();
  if (l === "python" || l === "py") return highlightPython(line, caps);
  if (l === "bash" || l === "sh" || l === "shell" || l === "zsh") return highlightBash(line, caps);
  if (l === "javascript" || l === "js" || l === "typescript" || l === "ts") return highlightJs(line, caps);
  if (l === "json") return highlightJson(line, caps);
  return caps.color ? paint(line, CODE_FG, caps) : line;
}

function codeBar(caps: Capabilities): string {
  return caps.unicode ? "\u2502" : "|";
}

/** Render one highlighted code block as a full-width dark panel. */
export function renderCodeBlock(
  lang: string,
  code: string,
  caps: Capabilities,
  columns: number,
): string {
  const cacheKey = `${getTheme().name}:${caps.color}:${caps.unicode}:${columns}:${lang}:${code}`;
  const cached = codeBlockCache.get(cacheKey);
  if (cached) return cached;

  const lines = code.replace(/\n$/, "").split("\n");
  const label = (lang || "code").toLowerCase();
  const out: string[] = ["\n"];

  if (!caps.color) {
    const edge = codeBar(caps);
    out.push(`  ${edge} ${label}`);
    for (const line of lines) out.push(`  ${edge} ${line}`);
    return rememberCodeBlock(cacheKey, out.join("\n") + "\n");
  }

  // A solid accent left bar gives the panel a continuous, intentional edge.
  const edge = caps.unicode ? "\u258c" : "|";
  const edgeColor = sampleGradient(getTheme().accent, 0.25);
  const rule = caps.unicode ? "\u2500" : "-";
  // " <edge> " => 1 + 1 + 1 visible columns before content.
  const PREFIX = 3;

  const open = (content: string, plainLen: number): string => {
    const pad = Math.max(0, columns - plainLen);
    return (
      bgOpen(CODE_BG, caps) +
      ` ${fgOpen(edgeColor, caps)}${edge}${RESET}${bgOpen(CODE_BG, caps)} ` +
      content +
      " ".repeat(pad) +
      RESET
    );
  };

  // Header: muted language tag followed by a faint rule to the edge.
  const tag = `${label} `;
  const ruleLen = Math.max(0, columns - PREFIX - tag.length);
  out.push(
    open(
      fgOpen(getTheme().dim, caps) + tag + rule.repeat(ruleLen),
      PREFIX + tag.length + ruleLen,
    ),
  );

  for (const line of lines) {
    out.push(open(highlightLine(lang, line, caps), PREFIX + [...line].length));
  }

  return rememberCodeBlock(cacheKey, out.join("\n") + "\n");
}

function rememberCodeBlock(key: string, value: string): string {
  if (codeBlockCache.size >= CODE_BLOCK_CACHE_LIMIT) {
    const oldest = codeBlockCache.keys().next().value;
    if (oldest) codeBlockCache.delete(oldest);
  }
  codeBlockCache.set(key, value);
  return value;
}

function formatMarkdownEmphasis(text: string, caps: Capabilities): string {
  if (!text.includes("**") && !text.includes("__")) return text;
  return text.replace(/(\*\*|__)(.+?)\1/g, (_match, _marker, inner: string) => bold(inner, caps));
}

/** Highlight inline `code` spans and basic Markdown emphasis inside prose. */
export function formatInlineCode(text: string, caps: Capabilities): string {
  if (!text.includes("`")) return formatMarkdownEmphasis(text, caps);
  const parts = text.split(/(`[^`\n]+`)/g);
  return parts
    .map((part) => {
      if (part.startsWith("`") && part.endsWith("`")) {
        const inner = part.slice(1, -1);
        return caps.color
          ? bgOpen(CODE_BG, caps) + fgOpen(STR, caps) + ` ${inner} ` + RESET
          : inner;
      }
      return formatMarkdownEmphasis(part, caps);
    })
    .join("");
}
