import {
  bold,
  type Capabilities,
  dim,
  formatEditSummary,
  getTheme,
  gradientText,
  MotionDriver,
  showBanner,
  StepList,
  StreamReveal,
} from "agentish-ui";
import { VERSION } from "../config/defaults.js";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function ticked(
  motion: MotionDriver,
  ms: number,
  perTick: () => void,
  interval = 90,
): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    perTick();
    await sleep(interval);
  }
}

function header(caps: Capabilities, text: string): void {
  process.stdout.write(`\n  ${dim("\u2500\u2500", caps)} ${bold(gradientText(text, caps), caps)}\n`);
}

export async function runMotionDemo(caps: Capabilities): Promise<void> {
  await showBanner({ caps, version: VERSION, tagline: `motion showcase \u00b7 ${getTheme().name}` });

  header(caps, "thinking");
  const thinking = new MotionDriver({ caps });
  thinking.start("thinking", "thinking", "designing the approach");
  await sleep(2600);
  thinking.succeed("Planned the change.");

  header(caps, "reading files");
  for (const [file, total] of [
    ["src/app.ts", 240],
    ["src/router.ts", 96],
    ["packages/ui/src/motion/motion.ts", 312],
  ] as const) {
    const m = new MotionDriver({ caps });
    m.start("read", "reading", file);
    m.update({ total });
    await ticked(m, 900, () => m.tick(Math.ceil(total / 12)));
    m.succeed(`${dim(file, caps)}`);
  }

  header(caps, "searching");
  const search = new MotionDriver({ caps });
  search.start("search", "searching", '"streamChat"');
  await ticked(search, 1600, () => {
    if (Math.random() > 0.6) search.tick();
  });
  search.succeed("Found 7 matches across 3 files.");

  header(caps, "editing");
  const edit = new MotionDriver({ caps });
  edit.start("edit", "editing", "apps/cli/src/agent/conversation.ts");
  const targetAdds = 18;
  const targetDels = 4;
  const editSteps = 14;
  for (let i = 1; i <= editSteps; i++) {
    const t = i / editSteps;
    edit.update({
      adds: Math.round(targetAdds * t),
      dels: Math.round(targetDels * t),
    });
    await sleep(1300 / editSteps);
  }
  edit.succeed(`${formatEditSummary(3, targetAdds, targetDels, caps)}.`);

  header(caps, "running command");
  const bash = new MotionDriver({ caps });
  bash.start("bash", "running", "npm test");
  await sleep(1600);
  bash.succeed("Command exited 0.");

  header(caps, "verification");
  const steps = new StepList(["typecheck", "lint", "test", "build"], caps);
  steps.begin();
  const labels = ["typecheck", "lint", "test", "build"];
  for (let i = 0; i < labels.length; i++) {
    steps.setStatus(i, "running");
    await sleep(750);
    steps.setStatus(i, "ok");
  }
  steps.end();

  header(caps, "streaming reply");
  const reveal = new StreamReveal(caps);
  await reveal.type(
    "Done. I refactored the turn loop, added the scan animation, and all checks pass.\nWant me to open a PR?",
  );

  process.stdout.write(`\n  ${bold(gradientText("ish \u2014 ready.", caps), caps)}\n\n`);
}
