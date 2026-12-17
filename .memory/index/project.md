# Project Index

## Purpose

`dsh-session-auto-switch` is a DSH Web Client plugin that prioritizes sessions waiting for an answer or approval over unread completions. It can switch automatically while the main-view session is running without a pending interaction, or manually from the composer or a customizable shortcut.

## Key files

- `docs/requirements.md`: behavior, assumptions, exclusions, and acceptance criteria.
- `docs/design.md`: confirmed architecture, module boundaries, interaction diagrams, and test design.
- [README.md](../../README.md): default Simplified Chinese guide to plugin behavior and local installation; [README.en.md](../../README.en.md) is the English version.
- `package.json`: DSH plugin metadata and supported runtime version.
- `package-lock.json`: pinned npm dependency tree for reproducible CI installs.
- `.github/workflows/ci.yml`: pull request and `main` push entry point for CI.
- `.github/workflows/verify.yml`: reusable Node.js matrix, dependency/security scan, and package-content verification.
- `.github/workflows/release.yml`: version-tag workflow that creates a GitHub Release with the verified archive.
- `cordis.patch.yml`: local bundle composition.
- `src/candidate-policy.js`: pure eligibility, filtering, and ordering rules.
- `src/coordinator.js`: subscribes to DSH observables and performs navigation.
- `src/plugin.js`: Client service injection and plugin composition.
- `src/ui.js`: icon-only composer button and configuration section on the Plugin Manager's bundle details page.
- `src/shortcuts.js` and `src/shortcut-settings.js`: DSH shortcut command registration, default and conflict handling, and the inline settings recorder.
- `src/switch-cue.js`: single visual timeline shared by automatic and manual navigation, with theme-aware slot components.
- `src/resource-cleanup.js`, `src/snapshot-store.js`: shared helpers for effect disposal/rollback and Client snapshot publication.
- `src/locales.js`: English and Chinese UI dictionaries.
- `scripts/build-client.mjs`: builds those source modules into `dist/client.js`.
- `dist/client.js`: generated DSH Client bundle entry; rebuild with `npm run build` or `npm test`.
- `dist/dsh-session-auto-switch-0.1.0.tgz`: installable release archive.
- `index.js`: Host volatile Config defaults for button visibility, automatic switching, switch cues, switch speed, and target order.
- `assets/locale/en.json`, `assets/locale/zh.json`: plugin metadata translations, exported under `./locale/*.json`.
- `assets/icon.svg`: Plugin Manager icon, exported under `./icon`.
- [screenshots.json](../../screenshots.json): dshmarket gallery paths for the animated prototypes in `assets/screenshots/`, excluded from the install package.
- `tests/client.test.js`: behavior tests using Node's built-in test runner.
- `.memory/domain/dsh-session-navigation.md`: verified runtime API contracts.
- `.memory/collaboration/rule-packaging.md`: user-confirmed package output and overwrite convention.
- `.memory/collaboration/rule-browser-debugging.md`: isolated Web verification workflow, only on explicit request.
- `.memory/collaboration/plan-dsh-marketplace.md`: pending submission to the third-party catalog used by dshmarket.

## State

The Git `main` branch tracks the GitHub repository. Static resources belong in `assets/`, and generated Client and release bundles belong in `dist/`. The public package and Loader entry ID are both `dsh-session-auto-switch`. Bundle settings use `configForms`.
