# Automatic Session Switching for DSH

[简体中文（默认）](README.md)

`dsh-session-auto-switch` is a DeepSeek Harness Web Client plugin that switches to sessions waiting for your answer or approval, or sessions with an unread completion. It switches automatically only while the current session is running and is not itself waiting for you. You can also switch manually from the composer toolbar or with a keyboard shortcut while the current session is idle.

Both modes prioritize sessions actively waiting for you. Within each group, **Recent** or **Farthest** uses the session's last update time, not its creation time. The same pending request can trigger automatic switching only once per plugin load; you can still switch back manually. In the bundle's **Configure** section in Plugin Manager, you can toggle the manual button, automatic switching, and the switch cue, choose the switch speed, or change the sort order. All three toggles default to on, the default speed is **Slow**, and the default order is **Recent**. Select **Save** to apply changes.

The plugin uses DSH's Session catalog, unified Session status, and Workspace navigation services. It does not answer questions, grant approvals, stop or resume work, submit prompts, edit conversations, or mark Sessions read. Only active DSH interaction requests count as waiting—not questions in ordinary messages, read-only reviews, or prompts the agent has already continued past. Both modes wait for the Session list and reading-state baseline. Automatic switching does not inspect whether text is currently being edited in the composer.

With **Switch cue** on, automatic and manual switches show a stationary highlight around the full rounded border of the normal composer and at the end of the target's sidebar row, where visible. **Fast** brightens for 300 ms, switches, then fades out over 550 ms. **Slow** brightens for 400 ms, holds for 300 ms, switches, then eases in and out over 900 ms. Slow is the default. A manual preview is canceled if the current session or best target changes before navigation. After navigation, a state update that produces a new automatic target immediately replaces the current fade with a new preview. The glow adapts to light and dark themes and does not decorate question or approval cards. Turning the cue off preserves navigation without the glow or its delay. The same applies when Reduce Motion is on or the runtime cannot detect that preference.

## Manual switch shortcut

In the bundle's **Configure → Session switching** section, find **Manually switch sessions**. Select **Change** or **Record**, then press and release a combination. Press `Esc` to leave the recorder. Changes save immediately in DSH's device-local shortcuts, separately from the bundle's **Save** button. An occupied combination is reported inline, and the previous binding is kept. Use **···** to clear the binding or restore the default.

- Desktop defaults: physical `Ctrl+J` on both macOS and Windows (macOS uses the Control key, not Command). Web keeps `⌥⇧⌘J` on macOS and `Ctrl+Alt+Shift+J` on Windows; Linux remains unbound. If a default is already occupied, the row shows **Not set** and no substitute is assigned. The browser or operating system may still intercept some combinations.
- The shortcut works only in the DSH window, outside terminals and dialogs. It still works with the composer button hidden or automatic switching disabled. It does nothing when there is no eligible session.

## Build and test

Use Node.js and run:

```sh
npm test
```

The test command rebuilds `dist/client.js` from `src/` and runs the Node.js built-in tests. Static plugin resources live in `assets/`. Tests use Node's built-in runner; the DSH bundle manifest declares its Host schema dependency for installation.

## Local bundle

The workspace directory is a local DSH bundle for `^0.3.0-rc.2`. From **Plugins** > **Add plugin**, select the installation archive in `dist/` or point DSH at this directory after building. Open the bundle page and use its **Configure** section to set the switch speed and other options; the default speed is **Slow**. Disable or remove it in Plugin Manager; there is no per-session pause control.

If a save fails, for example because another page saved first, your edits are kept. Review the settings and select **Save** again when ready; the plugin does not retry automatically.

The renamed bundle has a new package name and Loader entry ID. If you installed the old Session auto-jump bundle, disable or remove it before enabling this one to avoid duplicate switching. Reapply any custom settings on the new bundle page; the old entry's settings are not migrated automatically.
