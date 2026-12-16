# Lunar Music — handoff notes

Everything an incoming developer/agent needs to continue this project without re-deriving it.
For the public-facing feature tour, see `README.md` (English/Japanese).

## Snapshot

- **What**: unofficial YouTube Music desktop client (Electron). The real
  `music.youtube.com` page runs hidden for login/playback; catalog data
  (search, library, lyrics, history) comes from InnerTube (`youtubei.js`,
  `WEB_REMIX`) in the main process.
- **Repo**: `git@github.com:AYULAR/Lunar-Music.git`, branch `main`, project at `~/LunarMusic`.
- **Profile/settings**: `~/.config/lunar-music/settings.json`; session partition `persist:lunar-music`.
- **Release**: bump version → `git tag vX.Y.Z` → push branch+tag. `.github/workflows/release.yml`
  builds Windows (NSIS + portable), macOS (dmg), Linux (AppImage) and publishes a GitHub Release.
  Windows builds are unsigned (SmartScreen: "More info → Run anyway").

## Run / check / build

```sh
npm install
npm start          # dev run
npm run check      # node --check on main/preload/renderer
```

Local Windows builds need bundled binaries in `build-resources/yt-dlp/`
(`yt-dlp.exe`, `ffmpeg.exe`; gitignored) — see the workflow file for fetch steps.
Useful env hooks: `AURA_REMOTE_DEBUGGING_PORT=9222`, `AURA_START_VIEW=home|library|settings|player`,
`AURA_TEST_SEARCH=...`, `AURA_DEBUG=1`. The renderer exposes `window.lunarDebug`.

## Architecture map

- `main.js` — everything server-side:
  - Guest bridge (`guestGetState`, `guestClick`, …), state polling (`pushStateNow`), queue seed model.
  - InnerTube parsers/caching for search/home/artist/album/playlist/library/history/lyrics.
  - History: explicit `addToWatchHistory()` ping per track + periodic watch-time updates; raw
    `FEmusic_history` parsing with per-item `deleteToken` → feedback delete. Guest self-ping is
    blocked by a stats guard unless history recording is on.
  - Local HTTP API on `127.0.0.1:26538` (Pear-compatible `/api/v1` + Lunar extensions) and the
    `tools/lunarctl.mjs` CLI that talks to it.
  - Optional mpv engine (direct `ytdl://` playback, limusic-style), Discord Rich Presence over
    local IPC, downloads via `yt-dlp`, sleep timer, visualizer sampling loop (`viz-active` IPC).
  - Pitch: guest = WebAudio granular shifter inserted in the EQ graph (tempo preserved);
    mpv = native `pitch` property (factor, `2^(semis/12)`).
  - A-B loop: guest = injected interval seeking back to A; mpv = `ab-loop-a/b` properties.
- `preload.js` — `window.lunar` IPC surface (keep main/renderer decoupled through it).
- `renderer/` — custom UI: navigation stack with scroll preservation, search, pages,
  queue panel (delegated drag), lyrics, settings (incl. key-binding modal), cava-core
  visualizer, theater mode, splash.

## Hard-won invariants (see also AGENTS.md)

- **Queue**: full effective sequence lives in main (`queueList`/`queueIndex`, seeded from the
  guest queue: prefix + current + remainder). Manual/auto advances walk the index; explicit
  play resyncs. If the guest auto-advances to a different track than the seeded next, pause it
  and suppress its state from UI/history/notifications.
- **Thumbnails**: follow source aspect (square songs, landscape videos). The optimistic item
  thumbnail must survive the playback-start state packet (MediaSession artwork is a cropped
  variant) — keep it for the same video id regardless of item kind. Frame aspect = actual image
  aspect via `--art-aspect`; in theater mode the artwork *slot height* is fixed so song↔video
  switches don't move the UI below.
- **Responsiveness**: optimistic title/artwork/progress on click; stale packets for the previous
  track must not overwrite them. Play/pause flips optimistically; progress interpolates between polls.
- **Visualizer**: guest sends linear magnitude bands; renderer runs a cava-style core
  (gravity fall + integral smoothing + autosens) per frame. Sampling loop runs at 33ms only
  while the expanded player is open (`setVizActive`), else it backs off.
- **Lightweighting**: in mpv mode the guest page is not loaded initially (lazy-loads on Browse);
  idle polling backs off when no track is loaded.
- **Startup**: single-instance lock; stdout EPIPE guard (GUI launches close the pipe);
  playback-state persistence (throttled + on pause/quit), always *restored paused* with the
  guest muted at `dom-ready` to avoid an autoplay blip.

## Verification playbook

- Launch only via `scripts/verify-launch.sh` with `AURA_REMOTE_DEBUGGING_PORT=9222`
  (temporary workspace-5 rule, no focus steal). Drive CDP from short Node scripts in
  `/tmp/opencode/`; always `process.exit()`.
- If CDP port 9222 is taken, check for a leftover app-owned `mpv` process holding it.
- Use `Emulation.setDeviceMetricsOverride` for layout checks at 1920×1080 / 1366×840 / 1280×700 —
  works when the side monitor is absent. Hidden-window CSS animations may appear frozen in
  screenshots; emulation usually unsticks them.
- Clean up after real-account tests: delete test playlists, unsave test library additions.
- Never bind the real Discord IPC socket in tests (a fake server once unlinked Discord's socket).

## Known limitations / deferred

- **Embedded video in the expanded player is disabled**: the guest song element reports no video
  track (`readyState 0`) and the official video toggle is unreachable in the light DOM.
  Video tracks show artwork in expanded/theater modes. Revisit only with a plan (child-window
  mpv embed or visible-page design) — needs explicit decision.
- A full Tauri rewrite is deferred (per-OS WebViews risk the verified login/playback bridge).
- macOS/Linux release artifacts are built by CI but not yet smoke-tested on real machines.
- Pitch shifting in guest mode is granular DSP: expect slight latency (~140ms) and texture
  artifacts at large shifts. mpv mode is native and clean.

## Current state (at handoff)

- Version `0.1.2` (this tag). Profile defaults: theme light (maintainer's daily driver — don't
  leave it flipped), guest engine, ambient clock on, moon phase **off** by default, pitch 0,
  visualizer standard preset/accent/bars.
- Settings worth knowing: `playbackEngine` (`guest`|`mpv`, applies from the next track),
  `keyBindings` (object of action → key tokens; absent = defaults), `pitchSemitones` (integer),
  `showAmbientClock`, `showMoonPhase`, `recordYtmHistory`, API/Discord toggles.
- SSH push works via `~/.ssh/config` routing `github.com` → `ssh.github.com:443`
  (port 22 is blocked on some networks; the key is unencrypted, so no agent is required,
  though `ssh-agent` + `ssh-add` also works).
