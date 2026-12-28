<p align="center">
  <img src="assets/icon.svg" width="88" alt="Automatic Session Switching icon">
</p>

<h1 align="center">Automatic Session Switching for DSH</h1>

<p align="center">Switch automatically or manually to sessions that need your response or have unread completions.</p>

<p align="center">
  <a href="README.md">简体中文</a> · <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-session-auto-switch"><img src="https://img.shields.io/npm/v/dsh-session-auto-switch?logo=npm&color=CB3837" alt="npm version"></a>
  <a href="https://github.com/TanHonN/dsh-session-auto-switch/releases"><img src="https://img.shields.io/github/v/release/TanHonN/dsh-session-auto-switch" alt="GitHub Release"></a>
  <a href="https://github.com/TanHonN/dsh-session-auto-switch/actions/workflows/ci.yml"><img src="https://github.com/TanHonN/dsh-session-auto-switch/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <img src="https://img.shields.io/badge/DSH-0.3.x-188A78" alt="DSH 0.3 compatibility">
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-session-auto-switch">npm package</a> ·
  <a href="https://github.com/TanHonN/dsh-session-auto-switch/releases/latest">Download latest release</a>
</p>

`dsh-session-auto-switch` is a DeepSeek Harness Web Client plugin that switches to sessions waiting for your answer or approval, or sessions with an unread completion.

## Switching behavior

Automatic switching runs only while the current session is running and is not itself waiting for you. You can also switch manually from the composer toolbar or with a keyboard shortcut while the current session is idle. Both modes prioritize sessions actively waiting for you; within each group, **Recent** or **Farthest** sorts by last update time, not creation time. The same pending request can trigger automatic switching only once per plugin load, though you can still switch back manually.

Use the session-bubble lightning icon beside the manual switch button to cancel any waiting automatic switch and its preview. While automatic switching is active, the icon is intact; after pausing, a prominent slash crosses the bubble to show that automatic switching is inactive. Manual switches still work. Select it to resume: the plugin checks for a target again and starts the full wait. The pause has no time limit and clears when you reload the page or restart the app. Turning off the pause control hides its button, disables its shortcut and clears the pause without changing the **Automatic switching** setting.

The plugin uses DSH's Session catalog, unified Session status, and Workspace navigation services. It does not answer questions, grant approvals, stop or resume work, submit prompts, edit conversations, or mark Sessions read. Only active DSH interaction requests count as waiting—not questions in ordinary messages, read-only reviews, or prompts the agent has already continued past. Both modes exclude archived sessions and wait for the Session list, reading state, and archive list to be ready. Automatic switching does not inspect whether text is currently being edited in the composer.

Automatic switches, button clicks, and keyboard shortcuts all use **Switch speed**. **Fast** waits 300 ms and **Slow** (the default) waits 700 ms. When the wait ends, the plugin checks the current session and target again before switching.

**Switch cue** is on by default. The glow follows the full rounded borders of the normal composer and the target sidebar row, where visible. In Fast mode it brightens during the wait and fades over 550 ms after switching. In Slow mode it brightens for 400 ms, holds for 300 ms, and fades over 900 ms after switching. The glow adapts to light and dark themes and does not decorate question or approval cards. If a new automatic target becomes eligible during a fade, its preview replaces the fade.

The same wait applies when the cue is off, Reduce Motion is on, or the runtime cannot detect the preference. If you change cue visibility during the wait, the switch keeps its original timing.

## Installation and configuration

Plugin `0.1.3` requires DSH `>=0.4.0-rc.1 <0.5.0-0`. It targets the 0.4 series starting with `0.4.0-rc.1` and excludes 0.5 prereleases and stable releases. Client interfaces were checked against the source shipped with DSH `0.4.0-rc.1`. If you still use DSH 0.3, choose plugin version `0.1.2` instead.

From **Plugins** > **Add plugin**, enter the npm package name `dsh-session-auto-switch` or select the `.tgz` from [GitHub Releases](https://github.com/TanHonN/dsh-session-auto-switch/releases). For local development, use the archive in `dist/` or point DSH at this directory after building. Open **Configure** on the bundle page to set the switch speed and other options. The default speed is **Slow**. Use Plugin Manager to disable or remove the bundle.

In the bundle's **Configure** section in Plugin Manager, you can toggle the manual button, automatic switching, the pause control, and the switch cue, choose the switch speed, or change the sort order. All four toggles default to on, the default speed is **Slow**, and the default order is **Recent**. Select **Save** to apply changes.

If a save fails, for example because another page saved first, your edits are kept. Review the settings and select **Save** again when ready; the plugin does not retry automatically.

If you installed Session auto-jump or the local preview `@local/dsh-session-auto-switch`, disable or remove the old bundle before enabling this release. Review and reapply any custom settings on the new bundle page.

## Keyboard shortcuts

In the bundle's **Configure → Session switching** section, find **Manually switch sessions**. Select **Change** or **Record**, then press and release a combination. Press `Esc` to leave the recorder. Changes save immediately in DSH's device-local shortcuts, separately from the bundle's **Save** button. An occupied combination is reported inline, and the previous binding is kept. Use **···** to clear the binding or restore the default.

- Desktop defaults: physical `Ctrl+J` on both macOS and Windows (macOS uses the Control key, not Command). Web keeps `⌥⇧⌘J` on macOS and `Ctrl+Alt+Shift+J` on Windows; Linux remains unbound. If a default is already occupied, the row shows **Not set** and no substitute is assigned. The browser or operating system may still intercept some combinations.
- The shortcut works only in the DSH window, outside terminals and dialogs. It still works with the composer button hidden or automatic switching disabled. It does nothing when there is no eligible session.
- **Pause or resume automatic switching** has a separate recorder and no default binding. It is available while the pause control is enabled.

## Build and test

Use Node.js and run:

```sh
npm test
```

The test command rebuilds `dist/client.js` from `src/` and runs the Node.js built-in tests. Static plugin resources live in `assets/`; the DSH bundle manifest declares its Host schema dependency for installation.

GitHub Actions runs tests on Node.js 22 and 26 for pull requests to `main` and pushes to `main`. It audits dependencies, scans for secrets, and checks the generated package contents against the install archive in `dist/`. Pushing a tag that matches the version in `package.json`, such as `v0.1.3`, creates a GitHub Release with the verified archive after the checks pass. Once npm Trusted Publishing is configured for this workflow, it publishes that same archive to npm after the GitHub Release succeeds.
