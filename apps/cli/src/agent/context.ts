import { LIMITS } from "../config/defaults.js";
import type { ChatMessage } from "../provider/types.js";
import { contentToText } from "../provider/messages.js";
import type { ToolObservation } from "../tools/native.js";

export const COMPACT_SUMMARY_HEADER = "Previous conversation summary";

/** Rough character budget for outgoing context. */
export function estimateChars(messages: ChatMessage[]): number {
  return messages.reduce((sum, m) => sum + contentToText(m.content).length + 64, 0);
}

function compactToolContent(content: ChatMessage["content"]): string {
  const text = contentToText(content);
  if (text.length <= LIMITS.observationPreviewChars * 2) return text;
  return text.slice(0, LIMITS.observationPreviewChars * 2) + "\n… (compacted for context)";
}

/** Trim older tool results while keeping recent turns intact. */
export function governContext(messages: ChatMessage[]): ChatMessage[] {
  if (estimateChars(messages) <= LIMITS.contextCharBudget) return messages;

  const out: ChatMessage[] = [];
  let toolSlots = 0;

  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!;
    if (msg.role === "tool") {
      toolSlots++;
      if (toolSlots > 6) {
        out.unshift({
          ...msg,
          content: compactToolContent(msg.content ?? ""),
        });
        continue;
      }
    }
    out.unshift(msg);
  }

  while (estimateChars(out) > LIMITS.contextCharBudget && out.length > 2) {
    const idx = out.findIndex((m, i) => i > 0 && m.role === "tool");
    if (idx === -1) break;
    out.splice(idx, 1);
  }

  return out;
}

export function observationKey(obs: ToolObservation): string {
  return `${obs.operation}:${obs.path ?? ""}:${obs.digest}`;
}

function cleanContent(content: ChatMessage["content"], max = 360): string {
  const text = contentToText(content)
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  return text.length <= max ? text : `${text.slice(0, max - 3)}...`;
}

function toolSummary(content: ChatMessage["content"]): string {
  const text = contentToText(content);
  const firstLine = text.split("\n")[0] ?? "";
  const op = firstLine.match(/\bop=([^\s]+)/)?.[1];
  const path = firstLine.match(/\bpath=([^\s]+)/)?.[1];
  const exit = firstLine.match(/\bexit=([^\s]+)/)?.[1];
  const parts = [op ? `op=${op}` : "tool"];
  if (path) parts.push(`path=${path}`);
  if (exit) parts.push(`exit=${exit}`);
  return parts.join(" ");
}

/**
 * Deterministic fallback compaction. This is intentionally factual rather than
 * clever: it keeps user goals, assistant decisions, and compact tool metadata.
 */
export function buildLocalContextSummary(messages: ChatMessage[]): string {
  const userNotes: string[] = [];
  const assistantNotes: string[] = [];
  const toolNotes: string[] = [];

  for (const message of messages) {
    if (message.role === "system") continue;
    if (message.role === "user") {
      const text = cleanContent(message.content);
      if (text) userNotes.push(text);
    } else if (message.role === "assistant") {
      if (message.tool_calls?.length) {
        toolNotes.push(
          `assistant requested tools: ${message.tool_calls.map((call) => call.function.name).join(", ")}`,
        );
      }
      const text = cleanContent(message.content);
      if (text) assistantNotes.push(text);
    } else if (message.role === "tool") {
      toolNotes.push(toolSummary(message.content));
    }
  }

  const lines = [COMPACT_SUMMARY_HEADER + ":"];
  if (userNotes.length) {
    lines.push("- User goals:");
    for (const note of userNotes.slice(-8)) lines.push(`  - ${note}`);
  }
  if (assistantNotes.length) {
    lines.push("- Assistant progress:");
    for (const note of assistantNotes.slice(-6)) lines.push(`  - ${note}`);
  }
  if (toolNotes.length) {
    lines.push("- Tool activity:");
    for (const note of toolNotes.slice(-12)) lines.push(`  - ${note}`);
  }

  if (lines.length === 1) {
    lines.push("- No prior conversation content to preserve.");
  }

  return lines.join("\n");
}

export function compactSummaryMessage(summary: string): ChatMessage {
  return {
    role: "user",
    content:
      `${COMPACT_SUMMARY_HEADER}:\n` +
      "Use this as the preserved context from earlier turns. Do not repeat it to the user unless asked.\n\n" +
      summary.replace(new RegExp(`^${COMPACT_SUMMARY_HEADER}:\\n?`), "").trim(),
  };
}
