import type { ChatMessage, MessageContent, MessageContentPart, PromptImage } from "./types.js";

const IMAGE_CHIP_RE = /\[Image \d+\]/g;

/** Build a user message, using multimodal content when images are attached. */
export function buildUserMessage(text: string, images?: PromptImage[]): ChatMessage {
  const trimmed = text.trim();
  if (!images?.length) {
    return { role: "user", content: trimmed };
  }

  const parts: MessageContentPart[] = [];
  if (trimmed) parts.push({ type: "text", text: trimmed });
  for (const img of images) {
    parts.push({
      type: "image_url",
      image_url: { url: `data:${img.mime};base64,${img.base64}` },
    });
  }
  return { role: "user", content: parts.length === 1 && parts[0]!.type === "text" ? trimmed : parts };
}

/** Flatten message content to a string for logging / compaction. */
export function contentToText(content: MessageContent | undefined): string {
  if (content == null) return "";
  if (typeof content === "string") return content;
  return content
    .map((part) => {
      if (part.type === "text") return part.text;
      if (part.type === "image_url") return "[image]";
      return "";
    })
    .filter(Boolean)
    .join(" ");
}

/** Extract image chips from raw input text in document order. */
export function imagesFromChips(text: string, store: Map<string, PromptImage>): PromptImage[] {
  const found: PromptImage[] = [];
  for (const match of text.matchAll(IMAGE_CHIP_RE)) {
    const img = store.get(match[0]);
    if (img) found.push(img);
  }
  return found;
}

/** Remove image chip placeholders from visible text. */
export function stripImageChips(text: string): string {
  return text.replace(IMAGE_CHIP_RE, " ").replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n").replace(/  +/g, " ").trim();
}
