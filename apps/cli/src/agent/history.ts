import type { ChatMessage } from "../provider/types.js";
import { contentToText } from "../provider/messages.js";

export interface RewindResult {
  messages: ChatMessage[];
  removedTurns: number;
}

function isProtectedContext(message: ChatMessage, index: number): boolean {
  if (index === 0 && message.role === "system") return true;
  return message.role === "user" && contentToText(message.content).startsWith("Previous conversation summary:");
}

/**
 * Drop the most recent user turns plus everything that followed each turn.
 * Keeps the system prompt and compact summary messages intact.
 */
export function rewindMessages(messages: ChatMessage[], turns = 1): RewindResult {
  const keep = messages.map((message) => ({ ...message }));
  const target = Math.max(1, Math.floor(turns));
  let removedTurns = 0;

  while (removedTurns < target) {
    let idx = -1;
    for (let i = keep.length - 1; i >= 0; i--) {
      const message = keep[i]!;
      if (message.role === "user" && !isProtectedContext(message, i)) {
        idx = i;
        break;
      }
    }
    if (idx === -1) break;
    keep.splice(idx);
    removedTurns++;
  }

  return { messages: keep, removedTurns };
}
