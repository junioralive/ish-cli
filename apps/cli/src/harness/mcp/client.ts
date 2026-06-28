import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import type { Json } from "../../tools/paths.js";

export interface McpServerSpec {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  timeoutMs?: number;
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpCallResult {
  content?: Array<{ type: string; text?: string; [key: string]: unknown }>;
  isError?: boolean;
  [key: string]: unknown;
}

export interface McpClient {
  listTools(): Promise<McpTool[]>;
  callTool(name: string, args: Json): Promise<McpCallResult>;
  close(): void;
}

interface JsonRpcResponse {
  id?: string | number;
  result?: unknown;
  error?: { message?: string; code?: number; data?: unknown };
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

/** Minimal MCP stdio JSON-RPC client for tool discovery and calls. */
export class StdioMcpClient implements McpClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private readonly pending = new Map<string | number, PendingRequest>();
  private initialized = false;

  constructor(
    private readonly id: string,
    private readonly spec: McpServerSpec,
  ) {}

  async listTools(): Promise<McpTool[]> {
    await this.ensureInitialized();
    const result = (await this.request("tools/list", {})) as { tools?: McpTool[] };
    return Array.isArray(result.tools) ? result.tools : [];
  }

  async callTool(name: string, args: Json): Promise<McpCallResult> {
    await this.ensureInitialized();
    return (await this.request("tools/call", { name, arguments: args })) as McpCallResult;
  }

  close(): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error(`MCP server ${this.id} closed before response ${String(id)}`));
    }
    this.pending.clear();
    this.child?.kill();
    this.child = null;
    this.initialized = false;
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    this.start();
    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "ish", version: "0.1.0" },
    });
    this.notify("notifications/initialized", {});
    this.initialized = true;
  }

  private start(): void {
    if (this.child) return;
    this.child = spawn(this.spec.command, this.spec.args ?? [], {
      cwd: this.spec.cwd,
      env: { ...process.env, ...(this.spec.env ?? {}) },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const lines = createInterface({ input: this.child.stdout });
    lines.on("line", (line) => this.handleLine(line));
    this.child.stderr.resume();
    this.child.on("error", (err) => this.rejectAll(err));
    this.child.on("exit", (code, signal) => {
      this.rejectAll(new Error(`MCP server ${this.id} exited (${code ?? signal ?? "unknown"})`));
      this.child = null;
      this.initialized = false;
    });
  }

  private request(method: string, params: Record<string, unknown>): Promise<unknown> {
    const child = this.child;
    if (!child) return Promise.reject(new Error(`MCP server ${this.id} is not running`));

    const requestId = randomUUID();
    const timeoutMs = this.spec.timeoutMs ?? 10_000;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`MCP request timed out: ${this.id}.${method}`));
      }, timeoutMs);
      this.pending.set(requestId, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: requestId, method, params }) + "\n");
    });
  }

  private notify(method: string, params: Record<string, unknown>): void {
    this.child?.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }

  private handleLine(line: string): void {
    if (!line.trim()) return;
    let msg: JsonRpcResponse;
    try {
      msg = JSON.parse(line) as JsonRpcResponse;
    } catch {
      return;
    }
    if (msg.id === undefined) return;
    const pending = this.pending.get(msg.id);
    if (!pending) return;
    this.pending.delete(msg.id);
    clearTimeout(pending.timer);
    if (msg.error) {
      pending.reject(new Error(msg.error.message ?? `MCP error ${msg.error.code ?? ""}`.trim()));
      return;
    }
    pending.resolve(msg.result);
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}
