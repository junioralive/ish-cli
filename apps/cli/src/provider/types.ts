export interface PromptImage {
  mime: string;
  base64: string;
}

export interface TextContentPart {
  type: "text";
  text: string;
}

export interface ImageContentPart {
  type: "image_url";
  image_url: { url: string };
}

export type MessageContentPart = TextContentPart | ImageContentPart;

export type MessageContent = string | null | MessageContentPart[];

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: MessageContent;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
}

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    strict?: boolean;
    parameters: Record<string, unknown>;
  };
}

export interface ToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface ChatCompletion {
  content: string;
  toolCalls: ToolCall[];
}

export interface IshClientOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
}
