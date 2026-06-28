# Release Checklist

Use this checklist before publishing `agentish-ui` and `agentish`.

## Verify

```bash
npm run build
npm run typecheck
npm test
node apps/cli/dist/main.js version
node apps/cli/dist/main.js doctor
```

Manual smoke checks:

- Start `node apps/cli/dist/main.js`.
- Resize the terminal smaller and larger while the prompt is open.
- Paste multiline text with `Cmd+V` on macOS or `Ctrl+V` on Windows/Linux; confirm it collapses to `[#1 +N lines]`.
- Paste a clipboard image with `Ctrl+V` on macOS or `Alt+V` on Windows/Linux; confirm `[Image 1]` appears.
- Toggle plan mode with `/plan` and Shift+Tab; confirm new sessions start with plan mode off.
- Run `/plugin browse`, `/plugin install`, `/plugin uninstall`, and `/plugins` against a safe test plugin.

## Publish

```bash
npm run publish:npm
```

Publishing order is `agentish-ui` first, then `agentish`.

## After Publish

```bash
npm view agentish version
npm view agentish-ui version
npm install -g agentish@latest
ish version
ish doctor
```
