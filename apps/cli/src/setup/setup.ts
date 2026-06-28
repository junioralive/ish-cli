import { emitKeypressEvents } from "node:readline";
import {
  bold,
  compactTitle,
  detectCapabilities,
  dim,
  fg,
  getTheme,
  sampleGradient,
} from "agentish-ui";
import { clearStoredKey, resolveApiKey, writeStoredKey } from "../config/credentials.js";

const caps = detectCapabilities();

function promptSecret(question: string): Promise<string> {
  return new Promise((resolve) => {
    const input = process.stdin;
    const output = process.stdout;
    output.write(question);

    if (!input.isTTY) {
      let buf = "";
      input.setEncoding("utf8");
      const onData = (d: string) => {
        buf += d;
        if (buf.includes("\n")) {
          input.off("data", onData);
          resolve(buf.split("\n")[0]!.trim());
        }
      };
      input.on("data", onData);
      return;
    }

    emitKeypressEvents(input);
    input.setRawMode(true);
    input.resume();
    let value = "";
    const mask = caps.unicode ? "\u2022" : "*";

    const onKey = (_str: string, key: { name?: string; sequence?: string; ctrl?: boolean }) => {
      if (key.ctrl && key.name === "c") {
        output.write("\n");
        process.exit(130);
      }
      if (key.name === "return" || key.name === "enter") {
        input.off("keypress", onKey);
        input.setRawMode(false);
        input.pause();
        output.write("\n");
        resolve(value.trim());
        return;
      }
      if (key.name === "backspace") {
        if (value.length > 0) {
          value = value.slice(0, -1);
          output.write("\b \b");
        }
        return;
      }
      const ch = key.sequence ?? "";
      if (ch && ch >= " ") {
        value += ch;
        output.write(fg(mask, sampleGradient(getTheme().accent, value.length / 40), caps));
      }
    };
    input.on("keypress", onKey);
  });
}

function looksLikeKey(key: string): boolean {
  return key.startsWith("ish_live_") && key.length > 16;
}

export async function runSetup(): Promise<void> {
  process.stdout.write(
    `\n  ${compactTitle(caps)} ${dim("welcome", caps)}\n` +
      `  ${dim("Paste your API key to start using ish.", caps)}\n` +
      `  ${dim("Get one at ish.chat \u203a settings \u203a API keys.", caps)}\n\n`,
  );

  const key = await promptSecret(`  ${dim("API key", caps)} ${dim("(ish_live_\u2026)", caps)} `);

  if (!key) {
    process.stdout.write(`\n  ${fg("No key entered. Setup cancelled.", { r: 255, g: 95, b: 95 }, caps)}\n\n`);
    process.exitCode = 1;
    return;
  }

  if (!looksLikeKey(key)) {
    process.stdout.write(
      `\n  ${fg("That doesn't look like an ish key (expected ish_live_\u2026).", { r: 255, g: 180, b: 80 }, caps)}\n` +
        `  ${dim("Saving it anyway; set ISH_API_KEY or run ish again to replace it.", caps)}\n`,
    );
  }

  writeStoredKey(key);
  const check = caps.unicode ? "\u2714" : "+";
  process.stdout.write(
    `\n  ${fg(check, sampleGradient(getTheme().accent, 0.35), caps)} ${dim("Saved to ~/.ish/credentials.json", caps)}\n` +
      `  ${dim("Run", caps)} ${bold("ish", caps)} ${dim("to start.", caps)}\n\n`,
  );
}

export function runLogout(): void {
  const removed = clearStoredKey();
  const msg = removed ? "Signed out. Stored key removed." : "No stored key to remove.";
  process.stdout.write(`\n  ${dim(msg, caps)}\n\n`);
}

export async function ensureApiKey(flagKey?: string): Promise<string | null> {
  const existing = resolveApiKey(flagKey);
  if (existing) return existing;
  await runSetup();
  return resolveApiKey(flagKey);
}
