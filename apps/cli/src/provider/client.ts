import { DEFAULTS } from "../config/defaults.js";
import { elapsedMs, nowMs, trace } from "../telemetry/trace.js";
import { IshError } from "./errors.js";
import type { ChatCompletion, ChatMessage, IshClientOptions, ToolDefinition } from "./types.js";

export class IshClient {
  private _model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(opts: IshClientOptions) {
    this.apiKey = opts.apiKey;
    this.baseUrl = (opts.baseUrl ?? DEFAULTS.baseUrl).replace(/\/$/, "");
    this._model = opts.model ?? DEFAULTS.model;
  }

  get model(): string {
    return this._model;
  }

  setModel(model: string): void {
    this._model = model.trim();
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.apiKey}`,
      "Content-Type": "application/json",
    };
  }

  private async mapError(res: Response): Promise<IshError> {
    let detail = "";
    try {
      const body = (await res.json()) as { error?: { message?: string; type?: string } };
      detail = body.error?.message ?? "";
      if (body.error?.type === "insufficient_credits" || res.status === 402) {
        return new IshError(
          "Insufficient ISH credits.",
          "Add credits at ish.chat \u203a settings \u203a credits, then try again.",
        );
      }
    } catch {
      /* ignore parse errors */
    }
    if (res.status === 401) {
      return new IshError("Invalid or missing API key.", "Set ISH_API_KEY or run ish to enter your key.");
    }
    if (res.status === 404) {
      return new IshError("Model not available.", "Run ish models to list available models.");
    }
    if (res.status === 429) {
      return new IshError("ish is rate limited right now.", "Wait a moment and try again.");
    }
    if (res.status >= 500) {
      return new IshError(
        detail || "ish is temporarily unavailable.",
        "This is usually transient \u2014 try again in a few seconds.",
      );
    }
    return new IshError(detail || `Request failed (${res.status}).`);
  }

  async listModels(): Promise<string[]> {
    const res = await fetch(`${this.baseUrl}/models`, { headers: this.headers() });
    if (!res.ok) throw await this.mapError(res);
    const body = (await res.json()) as { data?: Array<{ id: string }> };
    return (body.data ?? []).map((m) => m.id);
  }

  async completeChat(
    messages: ChatMessage[],
    tools?: ToolDefinition[],
    signal?: AbortSignal,
  ): Promise<ChatCompletion> {
    const startedAt = nowMs();
    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        model: this._model,
        messages,
        tools,
        tool_choice: tools?.length ? "auto" : undefined,
        stream: false,
      }),
      signal,
    });
    trace("request.complete", {
      mode: "json",
      ms: elapsedMs(startedAt),
      messages: messages.length,
      tools: tools?.length ?? 0,
    });
    if (!res.ok) throw await this.mapError(res);

    const body = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: import("./types.js").ToolCall[];
        };
      }>;
    };
    const message = body.choices?.[0]?.message;
    return {
      content: message?.content ?? "",
      toolCalls: message?.tool_calls ?? [],
    };
  }

  private async openStream(
    messages: ChatMessage[],
    tools?: ToolDefinition[],
    signal?: AbortSignal,
  ): Promise<Response> {
    const retriable = new Set([502, 503, 504]);
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const startedAt = nowMs();
      try {
        const res = await fetch(`${this.baseUrl}/chat/completions`, {
          method: "POST",
          headers: this.headers(),
          body: JSON.stringify({
            model: this.model,
            messages,
            tools,
            tool_choice: tools?.length ? "auto" : undefined,
            stream: true,
          }),
          signal,
        });
        trace("request.open_stream", {
          attempt,
          status: res.status,
          ms: elapsedMs(startedAt),
          messages: messages.length,
          tools: tools?.length ?? 0,
        });
        if (res.ok && res.body) return res;
        if (retriable.has(res.status) && attempt < maxAttempts) {
          await this.backoff(attempt, signal);
          continue;
        }
        throw await this.mapError(res);
      } catch (err) {
        if (err instanceof IshError) throw err;
        if (signal?.aborted) throw err;
        if (attempt < maxAttempts) {
          await this.backoff(attempt, signal);
          continue;
        }
      }
    }
    throw new IshError("Could not reach ish.", "Check your connection and try again.");
  }

  private backoff(attempt: number, signal?: AbortSignal): Promise<void> {
    const ms = 250 * 2 ** (attempt - 1);
    return new Promise((resolve, reject) => {
      const t = setTimeout(resolve, ms);
      signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(t);
          reject(new Error("aborted"));
        },
        { once: true },
      );
    });
  }

  async completeChatStreaming(
    messages: ChatMessage[],
    tools: ToolDefinition[] | undefined,
    onContent: (delta: string) => void,
    signal?: AbortSignal,
  ): Promise<ChatCompletion> {
    const res = await this.openStream(messages, tools, signal);
    if (!res.body) throw new IshError("ish returned an empty response.", "Try again.");

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    const startedAt = nowMs();
    let firstTokenMs: number | undefined;
    const toolCalls = new Map<number, import("./types.js").ToolCall>();
    const finish = (): ChatCompletion => {
      trace("stream.complete", {
        ms: elapsedMs(startedAt),
        chars: content.length,
        toolCalls: toolCalls.size,
        firstTokenMs,
      });
      return {
        content,
        toolCalls: [...toolCalls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call),
      };
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sep: number;
      while ((sep = buffer.indexOf("\n\n")) !== -1) {
        const chunk = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        for (const rawLine of chunk.split("\n")) {
          const lineStr = rawLine.trim();
          if (!lineStr.startsWith("data:")) continue;
          const data = lineStr.slice(5).trim();
          if (data === "[DONE]") {
            return finish();
          }
          try {
            const parsed = JSON.parse(data) as {
              choices?: Array<{
                delta?: {
                  content?: string;
                  tool_calls?: Array<{
                    index?: number;
                    id?: string;
                    type?: "function";
                    function?: {
                      name?: string;
                      arguments?: string;
                    };
                  }>;
                };
              }>;
            };
            const delta = parsed.choices?.[0]?.delta;
            if (delta?.content) {
              if (firstTokenMs === undefined) {
                firstTokenMs = elapsedMs(startedAt);
                trace("stream.first_token", { ms: firstTokenMs });
              }
              content += delta.content;
              onContent(delta.content);
            }
            for (const chunk of delta?.tool_calls ?? []) {
              const index = chunk.index ?? 0;
              const existing =
                toolCalls.get(index) ??
                ({
                  id: chunk.id ?? `tool-${index}`,
                  type: "function",
                  function: { name: "", arguments: "" },
                } satisfies import("./types.js").ToolCall);

              if (chunk.id) existing.id = chunk.id;
              if (chunk.type) existing.type = chunk.type;
              if (chunk.function?.name) existing.function.name += chunk.function.name;
              if (chunk.function?.arguments) existing.function.arguments += chunk.function.arguments;
              toolCalls.set(index, existing);
            }
          } catch {
            /* ignore keep-alive / non-JSON lines */
          }
        }
      }
    }

    return finish();
  }

  async *streamChat(messages: ChatMessage[], signal?: AbortSignal): AsyncGenerator<string, void, unknown> {
    const completion = await this.completeChatStreaming(
      messages,
      undefined,
      () => {
        /* consumed below from buffered content */
      },
      signal,
    );
    if (completion.content) yield completion.content;
  }
}

export { IshError } from "./errors.js";
export type { ChatMessage, ToolCall, ToolDefinition, ChatCompletion, PromptImage, MessageContent } from "./types.js";
