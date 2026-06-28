import {
  bold,
  type Capabilities,
  dim,
  fg,
  getTheme,
  gradientText,
  listThemes,
  pickFromList,
  sampleGradient,
  setTheme,
  THEMES,
} from "agentish-ui";
import type { IshClient } from "../provider/client.js";
import { isOnboarded, markOnboarded } from "../harness/state.js";

async function pickStartupModel(client: IshClient, caps: Capabilities): Promise<void> {
  let models: string[];
  try {
    models = await client.listModels();
  } catch {
    return;
  }
  if (models.length <= 1) return;

  const chosen = await pickFromList({
    caps,
    title: "pick a model",
    status: `default: ${client.model}`,
    items: [
      { label: "keep default", value: client.model, hint: dim(client.model, caps) },
      ...models
        .filter((m) => m !== client.model)
        .map((m) => ({ label: m, value: m })),
    ],
  });

  if (chosen && chosen !== client.model) {
    client.setModel(chosen);
    process.stdout.write(`\n  ${dim("model", caps)} ${fg(chosen, sampleGradient(getTheme().accent, 0.3), caps)}\n`);
  }
}

async function pickStartupTheme(caps: Capabilities): Promise<void> {
  const bar = (caps.unicode ? "█" : "#").repeat(10);
  const chosen = await pickFromList({
    caps,
    title: "pick a theme",
    status: "optional",
    items: [
      { label: "keep default", value: "__default__" },
      ...listThemes().map((name) => ({
        label: name,
        value: name,
        hint: gradientText(bar, caps, THEMES[name]!.accent),
      })),
    ],
  });

  if (chosen && chosen !== "__default__" && THEMES[chosen]) {
    setTheme(chosen);
    process.stdout.write(`\n  ${dim("theme", caps)} ${fg(chosen, sampleGradient(getTheme().accent, 0.3), caps)}\n`);
  }
}

/** One-time welcome flow after the API key is configured. */
export async function runOnboardingIfNeeded(client: IshClient, caps: Capabilities): Promise<void> {
  if (await isOnboarded()) return;
  if (!caps.tty) {
    await markOnboarded();
    return;
  }

  process.stdout.write(
    `\n  ${bold(gradientText("welcome", caps), caps)} ${dim("quick setup (optional)", caps)}\n` +
      `  ${dim("Pick a model and theme, or press Esc to keep defaults.", caps)}\n`,
  );

  await pickStartupModel(client, caps);
  await pickStartupTheme(caps);
  await markOnboarded();

  process.stdout.write(`\n  ${dim("ready - type a prompt or /help", caps)}\n\n`);
}
