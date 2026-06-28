import { type Capabilities, dim, MotionDriver, StreamReveal } from "agentish-ui";
import { LIMITS } from "../config/defaults.js";
import { getHarness } from "../harness/global.js";
import { peekPlanMode } from "../harness/state.js";
import type { ProjectFacts } from "../project/indexer.js";
import type { IshClient, ChatMessage, ToolCall } from "../provider/client.js";
import type { PromptImage } from "../provider/types.js";
import { buildUserMessage } from "../provider/messages.js";
import { elapsedMs, nowMs, trace } from "../telemetry/trace.js";
import { confirmAction, type ToolPolicy } from "../tools/policy.js";
import { estimateChars, governContext, observationKey } from "./context.js";
import { formatVerificationObservation, planVerification, repairLimitMessage, runVerification } from "./verify.js";

export type TurnPhase = "idle" | "thinking" | "tooling" | "verifying" | "streaming" | "cancelled";

export interface TurnState {
  phase: TurnPhase;
  stepCount: number;
  transitionReason: string;
  lastToolResultDigest: string;
  abortSignal?: AbortSignal;
  changedPaths: string[];
}

export interface AgentRuntimeOptions {
  client: IshClient;
  caps: Capabilities;
  history: ChatMessage[];
  policy: ToolPolicy;
  getProjectFacts: () => ProjectFacts | null;
  refreshProjectContext: () => Promise<void>;
}

function isAbort(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

export class AgentRuntime {
  private readonly observationCounts = new Map<string, number>();
  private readonly state: TurnState = {
    phase: "idle",
    stepCount: 0,
    transitionReason: "",
    lastToolResultDigest: "",
    changedPaths: [],
  };

  constructor(private readonly opts: AgentRuntimeOptions) {}

  getState(): TurnState {
    return { ...this.state, changedPaths: [...this.state.changedPaths] };
  }

  /** Run one user turn. Returns false if interrupted (ctrl+c). */
  async turn(input: string, images?: PromptImage[], signal?: AbortSignal): Promise<boolean> {
    this.state.phase = "thinking";
    this.state.stepCount = 0;
    this.state.transitionReason = "user_prompt";
    this.state.lastToolResultDigest = "";
    this.state.abortSignal = signal;
    this.state.changedPaths = [];
    this.observationCounts.clear();

    let verificationRepairAttempts = 0;
    this.opts.history.push(buildUserMessage(input, images));

    const motion = new MotionDriver({ caps: this.opts.caps });
    motion.start("thinking", "planning", "working through the request");
    const started = Date.now();

    try {
      for (let i = 0; i < LIMITS.maxToolSteps; i++) {
        if (signal?.aborted) return this.stopTurn(motion);
        if (Date.now() - started > LIMITS.maxTurnWallMs) {
          motion.fail("Turn timed out.");
          return true;
        }

        this.state.phase = "thinking";
        const messages = governContext(this.opts.history);
        trace("context.size", {
          chars: estimateChars(messages),
          messages: messages.length,
          rawMessages: this.opts.history.length,
        });

        let reveal: StreamReveal | undefined;
        const reply = await this.opts.client.completeChatStreaming(
          messages,
          getHarness().toolDefinitions(),
          (delta) => {
            if (!reveal) {
              this.state.phase = "streaming";
              motion.stop();
              reveal = new StreamReveal(this.opts.caps);
            }
            reveal.push(delta);
          },
          signal,
        );
        if (reveal) reveal.end();

        if (reply.toolCalls.length === 0) {
          this.state.phase = "streaming";
          if (!reveal) {
            motion.stop();
            this.printAssistant(reply.content);
          }
          this.opts.history.push({ role: "assistant", content: reply.content });
          this.state.phase = "idle";
          return true;
        }

        if (signal?.aborted) return this.stopTurn(motion);
        this.state.phase = "tooling";
        await this.runToolCalls(reply.toolCalls, motion, signal);
        if (signal?.aborted) return this.stopTurn(motion);

        if (this.state.changedPaths.length > 0) {
          await this.opts.refreshProjectContext();
        }

        const projectFacts = this.opts.getProjectFacts();
        const verifyPlan =
          !peekPlanMode() && projectFacts ? planVerification(this.state.changedPaths, projectFacts) : null;
        if (verifyPlan && this.opts.policy.getMode() !== "read-only") {
          const decision = this.opts.policy.evaluate("run_command");
          if (decision.needsConfirm) motion.stop();
          const confirmed =
            decision.allowed &&
            (!decision.needsConfirm ||
              (await confirmAction("Run verification", verifyPlan.command, this.opts.caps)));
          if (!confirmed) {
            motion.stop();
            this.opts.history.push({
              role: "user",
              content: `Verification (${verifyPlan.label}) was skipped by policy or user choice.`,
            });
            this.state.changedPaths = [];
            continue;
          }

          this.state.phase = "verifying";
          motion.start("bash", "verifying", verifyPlan.label);
          const result = await runVerification(verifyPlan, process.cwd());
          motion.succeed(result.ok ? "Checks passed." : "Checks failed.");
          this.state.changedPaths = [];

          if (result.ok) {
            this.opts.history.push({
              role: "user",
              content: formatVerificationObservation(verifyPlan, result, verificationRepairAttempts + 1),
            });
            verificationRepairAttempts = 0;
          } else {
            verificationRepairAttempts++;
            this.opts.history.push({
              role: "user",
              content:
                verificationRepairAttempts >= LIMITS.maxVerificationRepairAttempts
                  ? repairLimitMessage(verifyPlan, result, verificationRepairAttempts)
                  : formatVerificationObservation(verifyPlan, result, verificationRepairAttempts) +
                    "\nRepair the issue with the smallest safe edit, then verify again.",
            });
          }
        }

        motion.start("thinking", "reasoning", "checking the result");
      }

      motion.fail("Stopped after too many tool steps.");
      return true;
    } catch (err) {
      motion.stop();
      if (signal?.aborted || isAbort(err)) return this.stopTurn(motion, false);
      if (err instanceof Error && err.name === "IshError") {
        this.printError(err as Error & { hint?: string });
        return true;
      }
      throw err;
    } finally {
      if (this.state.phase !== "idle") this.state.phase = "idle";
    }
  }

  private stopTurn(motion: MotionDriver, stopMotion = true): boolean {
    this.state.phase = "cancelled";
    if (stopMotion) motion.stop();
    process.stdout.write(`\n  ${dim("stopped.", this.opts.caps)}\n\n`);
    return false;
  }

  private async runToolCalls(toolCalls: ToolCall[], motion: MotionDriver, signal?: AbortSignal): Promise<void> {
    this.opts.history.push({ role: "assistant", content: null, tool_calls: toolCalls });

    for (const call of toolCalls) {
      if (signal?.aborted) return;
      this.state.stepCount++;

      const name = call.function.name;
      const needsConfirm = this.opts.policy.evaluate(name).needsConfirm;
      motion.start(this.activityForTool(name), this.labelForTool(name), this.detailForTool(call));
      if (needsConfirm) motion.stop();

      const startedAt = nowMs();

      const result = await getHarness().runTool(name, call.function.arguments, {
        policy: this.opts.policy,
        caps: this.opts.caps,
        planMode: peekPlanMode(),
        onFileChanged: (path) => this.state.changedPaths.push(path),
      });
      trace("tool.duration", {
        tool: name,
        ok: result.ok,
        ms: elapsedMs(startedAt),
        outputChars: result.content.length,
        truncated: result.observation?.truncated,
      });

      if (result.observation) {
        const key = observationKey(result.observation);
        const count = (this.observationCounts.get(key) ?? 0) + 1;
        this.observationCounts.set(key, count);
        this.state.lastToolResultDigest = result.observation.digest;

        if (count > LIMITS.maxRepeatedObservations) {
          motion.fail("Repeated identical tool result; stopping loop.");
          this.opts.history.push({
            role: "tool",
            tool_call_id: call.id,
            content: "Stopped: same observation repeated too many times.",
          });
          return;
        }
      }

      if (!result.ok) motion.fail(result.content);

      this.opts.history.push({
        role: "tool",
        tool_call_id: call.id,
        content: result.content,
      });
    }
  }

  private activityForTool(name: string): "read" | "search" | "edit" | "bash" {
    if (name === "read_file") return "read";
    if (name === "write_file" || name === "edit_file") return "edit";
    if (name === "run_command") return "bash";
    return "search";
  }

  private labelForTool(name: string): string {
    if (name === "read_file") return "reading";
    if (name === "write_file" || name === "edit_file") return "editing";
    if (name === "run_command") return "running";
    return "searching";
  }

  private detailForTool(call: ToolCall): string {
    try {
      const args = JSON.parse(call.function.arguments || "{}") as { path?: unknown; command?: unknown };
      if (typeof args.path === "string") return args.path;
      if (typeof args.command === "string") return args.command;
      return call.function.name;
    } catch {
      return call.function.name;
    }
  }

  private printAssistant(text: string): void {
    if (!text.trim()) return;
    const reveal = new StreamReveal(this.opts.caps);
    reveal.push(text);
    reveal.end();
  }

  private printError(err: Error & { hint?: string }): void {
    process.stdout.write(`\n  ${err.message}\n`);
    if (err.hint) process.stdout.write(`  ${err.hint}\n`);
    process.stdout.write("\n");
  }
}
