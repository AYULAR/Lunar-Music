# Lunar Music — agent notes

Read `HANDOFF.md` first for the full picture (architecture, invariants, verification quirks, current state).

## Quick commands

```sh
npm start          # run the app (Electron)
npm run check      # syntax-check main.js / preload.js / renderer/renderer.js
npm version patch  # bump version (package.json + lockfile), no tag
git tag v0.1.3     # release: push branch + tag triggers .github/workflows/release.yml
```

## Verification (important)

- The app must be launched for CDP tests via `scripts/verify-launch.sh` (temporary Hyprland workspace-5 rule, then config reload — no permanent rule, no focus steal). Example:
  `AURA_REMOTE_DEBUGGING_PORT=9222 scripts/verify-launch.sh` in the background, then drive `http://127.0.0.1:9222/json/list` from a Node CDP script in `/tmp/opencode/`.
- Prefer short file-based CDP scripts with `process.exit()` and eval timeouts; long-running shell loops hang. Kill stray checker processes, never the app's mpv child by accident (a leftover mpv once held port 9222 and blocked CDP).
- Use `Emulation.setDeviceMetricsOverride` for size checks (works even when the side monitor on workspace 5 is absent).
- Real-account side effects: delete any test playlists/library saves you create. Never bind the real `$XDG_RUNTIME_DIR/discord-ipc-0` socket in tests.

## Invariants — do not break these

- Playback/login run in a hidden official `music.youtube.com` guest view. **Never click the guest queue button to read the queue** (it pauses playback); read `ytmusic-player-queue-item` element `data` instead.
- Queue is a seeded model in main (`queueList`/`queueIndex`); guest auto-advance races must be suppressed (pause guest + don't forward its state) when the seeded next track differs.
- History is the signed-in YouTube Music account history only (`FEmusic_history`), registered explicitly by main. With recording off, the guest stats guard must stay default-deny.
- Expanded-player artwork must not change size/crop when playback starts: keep the optimistic full-frame thumbnail for the same video id, and let the frame aspect follow the actual image (`--art-aspect`).
- Keep the EPIPE guard and single-instance lock at the top of `main.js`.
- Track clicks are optimistic (title/art/progress instantly); stale pre-navigation state must not overwrite them.
- Settings/profile live in `~/.config/lunar-music/`; Electron partition is `persist:lunar-music`. The maintainer uses light theme daily — don't leave the profile flipped to dark after tests (session-only `applyTheme()` calls are fine).

## Style

- Small logical commits, English imperative messages.
- Match existing code style; keep changes scoped. Confirm before tagging releases unless asked.
