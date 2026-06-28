import type { Capabilities } from "agentish-ui";
import { getHarness } from "../harness/global.js";
import type { HarnessTurnContext } from "../harness/types.js";
import { buildProjectIndex, formatProjectFacts, type ProjectFacts } from "../project/indexer.js";
import type { IshClient, ChatMessage } from "../provider/client.js";
import type { PromptImage } from "../provider/types.js";
import { ToolPolicy, type PolicyMode } from "../tools/policy.js";
import {
  buildLocalContextSummary,
  compactSummaryMessage,
  governContext,
} from "./context.js";
import { rewindMessages } from "./history.js";
import { SYSTEM_PROMPT } from "./prompts.js";
import { AgentRuntime, type TurnState } from "./runtime.js";

export class Conversation {
  private readonly history: ChatMessage[] = [];
  private readonly policy = new ToolPolicy("ask");
  private readonly pluginInstructions = new Map<string, string>();
  private projectFacts: ProjectFacts | null = null;
  private turnState: TurnState = {
    phase: "idle",
    stepCount: 0,
    transitionReason: "",
    lastToolResultDigest: "",
    changedPaths: [],
  };

  constructor(
    private readonly client: IshClient,
    private readonly caps: Capabilities,
  ) {
    this.history.push({ role: "system", content: SYSTEM_PROMPT });
  }

  private resetHistory(extraSystem = ""): void {
    this.history.length = 0;
    const pluginPrompt = getHarness().systemPromptExtensions();
    const injected = [...this.pluginInstructions.values()].join("\n\n");
    const parts = [SYSTEM_PROMPT, this.projectContext(), pluginPrompt, injected, extraSystem].filter(Boolean);
    const system = parts.join("\n\n").trim();
    this.history.push({ role: "system", content: system });
  }

  /** Inject plugin skill/command instructions into the system context. */
  injectPluginInstruction(text: string, key = "default"): void {
    this.pluginInstructions.set(key, text.trim());
    this.syncSystemContext();
  }

  clearPluginInstruction(key: string): void {
    this.pluginInstructions.delete(key);
    this.syncSystemContext();
  }

  private harnessContext(): HarnessTurnContext {
    return {
      client: this.client,
      convo: this,
      caps: this.caps,
      cwd: process.cwd(),
    };
  }

  private projectContext(): string {
    return this.projectFacts ? formatProjectFacts(this.projectFacts) : "";
  }

  private syncSystemContext(): void {
    const pluginPrompt = getHarness().systemPromptExtensions();
    const injected = [...this.pluginInstructions.values()].join("\n\n");
    const parts = [SYSTEM_PROMPT, this.projectContext(), pluginPrompt, injected].filter(Boolean);
    const system = parts.join("\n\n").trim();
    const first = this.history[0];
    if (first?.role === "system") {
      first.content = system;
    } else {
      this.history.unshift({ role: "system", content: system });
    }
  }

  async initProjectContext(): Promise<void> {
    this.projectFacts = await buildProjectIndex();
    this.resetHistory();
    await getHarness().init(this.harnessContext());
  }

  async refreshProjectContext(): Promise<void> {
    this.projectFacts = await buildProjectIndex();
    this.syncSystemContext();
  }

  getPolicyMode(): PolicyMode {
    return this.policy.getMode();
  }

  setPolicyMode(mode: PolicyMode): void {
    this.policy.setMode(mode);
  }

  getTurnState(): TurnState {
    return { ...this.turnState };
  }

  /** Run one user turn. Returns false if interrupted (ctrl+c). */
  async turn(input: string, images?: PromptImage[], signal?: AbortSignal): Promise<boolean> {
    if (!this.projectFacts) await this.initProjectContext();

    const runtime = new AgentRuntime({
      client: this.client,
      caps: this.caps,
      history: this.history,
      policy: this.policy,
      getProjectFacts: () => this.projectFacts,
      refreshProjectContext: () => this.refreshProjectContext(),
    });

    try {
      await getHarness().turnStart(input, this.harnessContext());
      const ok = await runtime.turn(input, images, signal);
      await getHarness().turnEnd(this.harnessContext());
      return ok;
    } finally {
      this.turnState = runtime.getState();
    }
  }

  /** Drop chat history and start fresh (keeps system prompt + project facts). */
  clear(): void {
    this.resetHistory();
  }

  /**
   * Summarize older turns into one compact message. Uses the model when
   * available, with a deterministic fallback so /compact never destroys context.
   */
  async compact(signal?: AbortSignal): Promise<string> {
    if (this.history.length <= 1) {
      return "nothing to compact";
    }

    const fallback = buildLocalContextSummary(this.history);
    let summary = fallback;

    try {
      const prompt: ChatMessage = {
        role: "user",
        content:
          "Summarize the conversation so far for future turns in ish.\n" +
          "Keep only durable facts: user goals, decisions, files touched, tool results, unresolved work, and verification status.\n" +
          "Be concise. Do not include greetings or filler.",
      };
      const reply = await this.client.completeChat(governContext([...this.history, prompt]), undefined, signal);
      if (reply.content.trim()) summary = reply.content.trim();
    } catch {
      summary = fallback;
    }

    this.resetHistory();
    this.history.push(compactSummaryMessage(summary));
    return "context summarized";
  }

  /** Replace in-memory history from a saved session. */
  loadMessages(messages: ChatMessage[]): void {
    this.history.length = 0;
    for (const m of messages) this.history.push({ ...m });
    if (this.projectFacts) this.syncSystemContext();
  }

  rewind(turns = 1): number {
    const result = rewindMessages(this.history, turns);
    this.history.length = 0;
    for (const message of result.messages) this.history.push(message);
    if (this.projectFacts) this.syncSystemContext();
    return result.removedTurns;
  }

  exportMessages(): ChatMessage[] {
    return this.history.map((m) => ({ ...m }));
  }
}
