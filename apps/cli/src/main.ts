#!/usr/bin/env node
import { detectCapabilities, setTheme } from "agentish-ui";
import { ensureHarness } from "./harness/global.js";
import { IshClient } from "./provider/client.js";
import { ensureApiKey, runLogout, runSetup } from "./setup/setup.js";
import { runPreflight } from "./setup/preflight.js";
import { runDoctor } from "./setup/doctor.js";
import { runUpdate } from "./setup/update.js";
import { runMotionDemo } from "./demo/motion-demo.js";
import { VERSION } from "./config/defaults.js";
import { harnessOptions, KNOWN_COMMANDS, needsHarness, parseArgs } from "./cli/args.js";
import { applyTheme, printHelp, runThemes } from "./cli/help.js";
import { reportError } from "./cli/errors.js";
import { runInteractive, runModels, runOneShot } from "./cli/interactive.js";
import type { ParsedArgs } from "./cli/args.js";

const caps = detectCapabilities();
const activeTurn = { current: null as AbortController | null };

process.on("SIGINT", () => {
  if (activeTurn.current) {
    activeTurn.current.abort();
    return;
  }
});

async function makeClient(args: ParsedArgs): Promise<IshClient | null> {
  const key = await ensureApiKey(args.apiKey);
  if (!key) return null;
  return new IshClient({ apiKey: key, model: args.model });
}

async function maybeInitHarness(args: ParsedArgs): Promise<void> {
  if (needsHarness(args)) {
    await ensureHarness(harnessOptions(args));
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  applyTheme(args);

  if (args.rest[0] && (args.command === "demo:motion" || args.command === "themes")) {
    setTheme(args.rest[0]);
  }

  if (args.command && !KNOWN_COMMANDS.has(args.command)) {
    await maybeInitHarness(args);
    await runPreflight({ caps, quiet: true });
    const prompt = [args.command, ...args.rest].join(" ");
    await runOneShot(prompt, args, caps, makeClient);
    return;
  }

  switch (args.command) {
    case "help":
      printHelp(caps);
      return;
    case "version":
      process.stdout.write(`ish v${VERSION}\n`);
      return;
    case "update":
      await runUpdate(caps, args.rest.includes("--run"));
      return;
    case "doctor":
      if (!(await runDoctor(caps))) process.exitCode = 1;
      return;
    case "setup":
    case "login":
      await runSetup();
      await runPreflight({ caps, quiet: false });
      return;
    case "logout":
      runLogout();
      return;
    case "models":
      await maybeInitHarness(args);
      await runModels(args, caps, makeClient);
      return;
    case "themes":
      runThemes(caps);
      return;
    case "demo:motion":
      await runMotionDemo(caps);
      return;
    default:
      await maybeInitHarness(args);
      await runPreflight({ caps, quiet: true });
      await runInteractive({ args, caps, makeClient, activeTurn });
  }
}

main().catch((err) => reportError(err, caps));
