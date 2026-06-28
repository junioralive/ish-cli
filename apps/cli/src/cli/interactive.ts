import { homedir } from "node:os";
import {
  bold,
  clearScreen,
  dim,
  fg,
  getTheme,
  gradientText,
  inputHint,
  pasteImageKeyLabel,
  pasteTextKeyLabel,
  pickConfirm,
  readMessage,
  sampleGradient,
  sessionHint,
  setInteractiveMode,
  showBanner,
  type Capabilities,
  type PromptImage,
} from "agentish-ui";
import { Conversation } from "../agent/conversation.js";
import { VERSION } from "../config/defaults.js";
import { IshClient } from "../provider/client.js";
import { reportError } from "./errors.js";
import { runOnboardingIfNeeded } from "../setup/onboarding.js";
import { handleSlash } from "../slash/handler.js";
import { SLASH_COMMANDS as CORE_SLASH_COMMANDS, buildDefaultSlashMenu } from "../slash/registry.js";
import { getHarness } from "../harness/global.js";
import { peekCavemanMode, loadIshState } from "../harness/state.js";
import { peekPlanModeFooter, togglePlanMode } from "../harness/plugins/plan.js";
import { printUpdateHintIfNeeded } from "../setup/update.js";
import { defaultSessionName, newSessionId, saveSession, sessionNameFromPrompt } from "../session/store.js";
import type { ParsedArgs } from "./args.js";
import { ConfirmBridge, setConfirmBridge } from "./confirm-bridge.js";

const GOODBYES = [
  "see you in the terminal.",
  "ship something nice.",
  "come back when the bugs return.",
  "may your builds stay green.",
  "until next prompt.",
];

function allSlashCommands() {
  const plugin = getHarness().slashCommands();
  const seen = new Set(CORE_SLASH_COMMANDS.map((c) => c.name));
  const extras = plugin.filter((c) => !seen.has(c.name));
  return [...CORE_SLASH_COMMANDS, ...extras];
}

/**
 * Print a header row with a left label and a right-aligned label (e.g. the
 * model on the left and paste/image shortcuts pinned to the top-right). Falls
 * back to the left label only when the terminal is too narrow to fit both.
 */
function writeHeaderLine(caps: Capabilities, left: string, right: string): void {
  const cols = caps.columns ?? process.stdout.columns ?? 80;
  const gap = cols - 2 - left.length - right.length - 1;
  if (gap < 2) {
    process.stdout.write(`  ${dim(left, caps)}\n`);
    return;
  }
  process.stdout.write(`  ${dim(left, caps)}${" ".repeat(gap)}${dim(right, caps)}\n`);
}

export function shortCwd(): string {
  const cwd = process.cwd();
  const home = homedir();
  return cwd === home ? "~" : cwd.startsWith(home + "/") ? `~${cwd.slice(home.length)}` : cwd;
}

export function sayGoodbye(caps: Capabilities): void {
  const line = GOODBYES[Math.floor(Math.random() * GOODBYES.length)]!;
  const title = gradientText("ISH", caps);
  process.stdout.write(`\n  ${title} ${dim("\u2014 because why not?", caps)}\n`);
  process.stdout.write(`  ${dim(line, caps)}\n\n`);
}

export interface InteractiveOptions {
  args: ParsedArgs;
  caps: Capabilities;
  makeClient: (args: ParsedArgs) => Promise<IshClient | null>;
  activeTurn: { current: AbortController | null };
}

export async function runInteractive(opts: InteractiveOptions): Promise<void> {
  const { args, caps, makeClient, activeTurn } = opts;

  setInteractiveMode(true);
  clearScreen();
  await showBanner({ caps, version: VERSION });

  const client = await makeClient(args);
  if (!client) return;

  await runOnboardingIfNeeded(client, caps);

  writeHeaderLine(
    caps,
    `model ${client.model}`,
    `shift+tab plan  \u00b7  ${pasteTextKeyLabel()}  \u00b7  ${pasteImageKeyLabel()}`,
  );
  void printUpdateHintIfNeeded(caps);

  const convo = new Conversation(client, caps);
  await loadIshState();
  await convo.initProjectContext();

  let firstMessage = true;
  let sessionId = newSessionId();
  let sessionName = defaultSessionName();
  let sessionDirty = false;
  let draftBuffer = "";
  const promptQueue: Array<{ text: string; images?: PromptImage[] }> = [];
  const promptHistory: string[] = [];
  const pasteStore = new Map<string, string>();
  const imageStore = new Map<string, PromptImage>();
  let processing = false;
  const confirmBridge = new ConfirmBridge();
  setConfirmBridge(confirmBridge);

  const persistSession = async (): Promise<void> => {
    if (!sessionDirty) return;
    await saveSession(sessionId, sessionName, convo.exportMessages(), process.cwd());
  };

  const session = {
    get id() {
      return sessionId;
    },
    get name() {
      return sessionName;
    },
    setId(id: string) {
      sessionId = id;
      sessionDirty = false;
    },
    setName(name: string) {
      sessionName = name;
    },
    markDirty() {
      sessionDirty = true;
    },
    persist: persistSession,
  };

  const processQueue = async (): Promise<void> => {
    if (processing) return;
    processing = true;
    while (promptQueue.length > 0) {
      const input = promptQueue.shift()!;
      activeTurn.current = new AbortController();
      try {
        await convo.turn(input.text, input.images, activeTurn.current.signal);
        if (!sessionDirty) sessionName = sessionNameFromPrompt(input.text);
        sessionDirty = true;
        await persistSession();
      } catch (err) {
        reportError(err, caps);
      } finally {
        activeTurn.current = null;
      }
    }
    processing = false;
  };

  const kickQueue = (): void => {
    void processQueue();
  };

  try {
    while (true) {
      if (confirmBridge.hasPending()) {
        const req = confirmBridge.peek();
        if (req) {
          const ok = await pickConfirm({ caps, title: req.title, detail: req.detail });
          confirmBridge.resolvePending(ok);
        }
        continue;
      }

      const hint = () => {
        const mode = peekCavemanMode();
        const caveman = mode === "off" ? undefined : `[CAVEMAN:${mode.toUpperCase()}]`;
        const queued = promptQueue.length > 0 ? `${promptQueue.length} queued` : undefined;
        const extra = [caveman, queued].filter(Boolean).join(" · ") || undefined;
        return firstMessage
          ? inputHint(caps)
          : sessionHint(caps, shortCwd(), extra);
      };
      const slashCommands = allSlashCommands();
      const { text, images, eof, sigint, sigintHint, yield: yielded } = await readMessage({
        caps,
        hint,
        modeFooter: () => peekPlanModeFooter(caps),
        onPlanToggle: () => {
          void togglePlanMode(convo);
        },
        commands: slashCommands,
        defaultMenu: buildDefaultSlashMenu(slashCommands),
        initialText: draftBuffer,
        history: promptHistory,
        pasteStore,
        imageStore,
        shouldYield: () => confirmBridge.hasPending(),
      });

      if (yielded) {
        draftBuffer = text;
        continue;
      }
      draftBuffer = "";

      if (sigintHint) {
        process.stdout.write(`\n  ${dim("ctrl+c again to exit", caps)}\n\n`);
        continue;
      }
      if (sigint) {
        if (processing && activeTurn.current) {
          activeTurn.current.abort();
          promptQueue.length = 0;
          process.stdout.write(`\n  ${dim("stopped.", caps)}\n\n`);
          continue;
        }
        sayGoodbye(caps);
        process.exit(0);
      }
      if (eof) break;

      const input = text.trim();
      if (!input) continue;
      if (input === "exit" || input === "quit") break;

      if (input.startsWith("/")) {
        if (processing) {
          process.stdout.write(
            `\n  ${dim("finish the current turn or ctrl+c to stop before slash commands", caps)}\n\n`,
          );
          continue;
        }
        const outcome = await handleSlash(input, { client, convo, caps, session });
        if (outcome === "exit") break;
        continue;
      }

      firstMessage = false;
      promptQueue.push({ text: input, images });
      kickQueue();
    }
  } finally {
    setConfirmBridge(null);
    setInteractiveMode(false);
  }

  await persistSession();
  sayGoodbye(caps);
}

export async function runOneShot(
  prompt: string,
  args: ParsedArgs,
  caps: Capabilities,
  makeClient: (args: ParsedArgs) => Promise<IshClient | null>,
): Promise<void> {
  const client = await makeClient(args);
  if (!client) return;
  const convo = new Conversation(client, caps);
  await convo.initProjectContext();
  await convo.turn(prompt);
}

export async function runModels(
  args: ParsedArgs,
  caps: Capabilities,
  makeClient: (args: ParsedArgs) => Promise<IshClient | null>,
): Promise<void> {
  const client = await makeClient(args);
  if (!client) return;
  const models = await client.listModels();
  process.stdout.write(`\n  ${bold(gradientText("models", caps), caps)}\n`);
  for (const m of models) {
    const marker = m === client.model ? fg(caps.unicode ? "\u2756" : "*", sampleGradient(getTheme().accent, 0.3), caps) : " ";
    process.stdout.write(`  ${marker} ${m}\n`);
  }
  process.stdout.write("\n");
}
