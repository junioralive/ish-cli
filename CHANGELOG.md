# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-06-28

### Added

- `ish doctor` command for install, tool, API, plugin, and MCP health checks
- First-run onboarding with optional model and theme selection
- Friendlier error messages for common network and API failures
- `/plugin browse` — interactive marketplace browser
- `/plugin info` — skills, commands, and MCP permission summary
- `/plugin health` — per-plugin health checks
- `/plugin uninstall` — remove installed plugins from the registry/cache
- `/plugin marketplace add owner/repo` — GitHub marketplace support
- `/plan` — session-local plan mode with Shift+Tab toggle, `plan.md` guidance, and tool-layer write/command guards
- `/shortcuts` — platform-specific keyboard shortcut reference
- Clipboard image paste (`[Image N]`) with base64 image payloads
- Large multiline text paste chips like `[#1 +100 lines]`
- Auto-reload after `/plugin install`
- Plugin health summary in `ish doctor`

### Changed

- Improved `/help`, `/plugins`, `/mcp`, and `/policy` slash command output
- Errors hide stack traces unless `ISH_DEBUG=1`
- `/plugin list` is a quiet alias for `/plugins`; `/plugin` is now action-oriented
- `/plugins` groups skills with descriptions under each plugin
- `/plugin marketplace list` shows plugin counts per marketplace
- `/plugin install` supports official marketplace sources (`url`, `git-subdir`, and local paths)
- Input rows soft-wrap instead of horizontal scrolling
- Prompt, picker, and choice UIs redraw on terminal resize
- Paste/image shortcuts are shown in the top header; footer hints stay compact

## [0.1.0] - 2026-06-28

### Added

- Interactive terminal coding agent with multiline input and slash commands
- Built-in tools: read, list, grep, edit, write, run command
- Session save, resume, rename, rewind, and compact
- Tool policy modes: ask, accept-edits, read-only
- Plugin harness with Claude Code install registry compatibility
- Lazy MCP bridge with `/mcp` and plugin-scoped server IDs
- Native Caveman mode toggle (`/caveman`) with plugin skill routing
- Fast startup path for `version`, `help`, `themes`, and `logout`
- Bundled ripgrep for search

[0.2.0]: https://github.com/junioralive/ish-cli/releases/tag/v0.2.0
[0.1.0]: https://github.com/junioralive/ish-cli/releases/tag/v0.1.0
