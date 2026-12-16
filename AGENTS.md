# Project Guide

This workspace contains `dsh-session-auto-switch`, a DeepSeek Harness plugin for automatically or manually opening sessions waiting for a user response or approval, or sessions with unread completions.

## Project map

- `docs/requirements.md` records confirmed requirements, implementation assumptions, and acceptance criteria.
- `README.md` is the default Simplified Chinese guide to plugin behavior and local installation; `README.en.md` is the English version.
- `src/candidate-policy.js` selects targets, `src/coordinator.js` owns DSH subscriptions and navigation, and `src/switch-cue.js` owns cue timing and decoration. `src/plugin.js`, `src/ui.js`, and `src/locales.js` wire the Client slots, settings and text with small resource and snapshot helpers. `index.js` declares Host config defaults and `scripts/build-client.mjs` assembles `dist/client.js` alongside `cordis.patch.yml`.
- `src/shortcuts.js` registers the manual command with DSH; `src/shortcut-settings.js` renders the inline keyboard recorder. DSH shortcut preferences are separate from the Host config form.
- `assets/` contains static plugin resources such as the icon and locale metadata; `dist/` contains generated bundle artifacts and must be rebuilt rather than edited by hand.
- `tests/` contains Node.js built-in test-runner checks for the shipped Client module.
- `.github/workflows/ci.yml` invokes the shared checks, `.github/workflows/verify.yml` runs tests/security/package validation, and `.github/workflows/release.yml` creates GitHub Releases for version tags.
- `package-lock.json` pins the npm dependency tree used by CI; `node_modules/` is disposable and ignored.
- Start with `.memory/MEMORY.md` for project knowledge and local collaboration rules. Read and maintain project memory using the `filetree-memory` skill. Local collaboration notes under `.memory/collaboration/` are ignored by Git.
- `.tmp/` is for disposable investigation and generated artifacts; it is ignored by Git.

## Working rules

- Follow the `filetree-structure` skill when organizing project files; keep static resources in `assets/` and generated build outputs in `dist/`.
- Do not initialize Git in this workspace unless the user asks.
- Keep automatic navigation limited to selecting a session; never submit, stop, or edit agent work.
- Manual navigation is available from the composer and the configurable DSH shortcut; automatic navigation requires the current main-view session to be running without a pending user interaction.
- Use the DSH Client services for current selection, running status, unread state, and navigation. Do not infer session identity from DOM or URLs.
- Update `docs/requirements.md` and `.memory/domain/dsh-session-navigation.md` when a behavior or DSH API assumption changes.
- Run `npm test` (Node.js built-in tests) after changes to the navigation rules.
- Tag releases as `v<package.json version>`; the release workflow attaches the verified install archive to GitHub Releases. npm and DSH marketplace publishing remain separate user-directed steps.
