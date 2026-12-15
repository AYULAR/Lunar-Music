# Lunar Music

![Expanded player](docs/screenshot.jpg)

Unofficial YouTube Music desktop client with a moonlit-glass UI.
Playback and login happen on the real `music.youtube.com` page, loaded
in a hidden Electron view; search, library, queue, lyrics and settings
are our own UI on top (InnerTube via `youtubei.js`).

> Fan-made prototype, not affiliated with Google or YouTube.
> Ad filtering and downloading are included as requested for this prototype.

## Get it

- **Windows / macOS / Linux**: grab a build from
  [GitHub Releases](https://github.com/AYULAR/Lunar-Music/releases)
  (Windows builds are unsigned, so choose **More info → Run anyway**
  when SmartScreen warns).
- **From source**: `npm install && npm start` (see "Run (dev)" below).

## Features

- Custom search with filter chips, rich suggestions, recent searches/plays;
  exact "artist + title" queries surface the matching track first
- Artist / album / playlist pages, library, and a unified YouTube Music
  account history (with per-item deletion)
- Own-playlist management: create, add/remove tracks, rename, describe, delete
- A single unified queue view: "play next" inserts into the generated queue
  and keeps your place in it; remove / move-to-front / drag-reorder
- Synced lyrics (LRCLIB when available), 5-band EQ + preamp/limiter,
  fade-in, output-device selection, skip-silence
- Downloads powered by bundled yt-dlp + ffmpeg, speed control that sticks,
  shuffle/repeat (with repeat-one badge), like sync, OS media keys option
- Local HTTP API (`/api/v1`, Pear Desktop compatible) and the `lunarctl` CLI
- Dark / light / OS-following themes, artwork-driven accent color,
  moon-phase sidebar widget, startup splash, playback-state resume
  (track, position, queue — restored paused)
- Keyboard shortcuts (press `?` in the app) and mouse side-button navigation

## Visual direction

**Ambient Jacket × moonlight glass**: the jacket-centric player over a
deep-night backdrop with the artwork itself blurred into the background,
glass panels, and a quiet starfield. No spinning-disc gimmick and no
progress-driven decoration.
Styling references: th-ch/youtube-music (Album Color / Ambient Mode),
InnerTune/Metrolist (dynamic color, but avoid generic Material look),
Spotube themes (Amp / Newsprint as coherent design languages).

Verified on a real machine:

- [x] Hidden official page keeps playing while our own UI is in front
- [x] Track title / artist / artwork / position polled from the page
- [x] Play-pause / next / prev / seek / volume commands to the page
- [x] Browse mode: official page shown below the toolbar (fallback)
- [x] Custom search UI: InnerTube (`youtubei.js`, WEB_REMIX) results in our
      own list; clicking a row plays it via the hidden official page
- [x] Official-like search results: top result card + Songs / Videos /
      Albums / Artists / Playlists sections, with filter chips
- [x] Artist / album / playlist pages (track lists, Play all)
- [x] Up next queue and plain lyrics views (from InnerTube)
- [x] Home feed; Library view (sign in via Browse; uses the guest session
      cookie for InnerTube — verified with a signed-in account: the
      "Liked Music" playlist etc. are returned)
- [x] Browse views are full-width (artwork steps aside) with a persistent
      mini player bar at the bottom; home cards for albums/playlists and
      a highlighted current-track row
- [x] Shuffle / repeat toggles via the hidden page's player bar
- [x] Ad filtering via `@ghostery/adblocker-electron` on the persistent session
      (note: generic lists alone do not stop YouTube Music in-stream ads,
      so the guest page also gets an ad handler: player-response ad pruning
      plus mute/speed-up/skip while an ad is playing)
- [x] Download current track via `yt-dlp` (needs `yt-dlp` + `ffmpeg` on PATH in dev)

Playback works without signing in (login only needed for library/Premium).
## Phased build plan (official/Metrolist-like UX)

- Phase 1 (done): app shell — sidebar nav (Home/Search/Library), top search,
  full-width browse views, persistent bottom player bar, expanded player
  view, native menu removed.
- Phase 2 (done): content fidelity — home greeting + card carousels with
  arrows, search shelves (songs/videos rows, albums/artists/playlists as
  carousels, filter chips), artist banner hero with Play/Shuffle (radio),
  album/playlist headers with track count + total duration and Play/Shuffle,
  library filter chips with card carousel. Hover play overlays on rows.
- Phase 3 (done): queue & lyrics side panels (lyrics highlight is
  progress-estimated, not true timestamp sync), like buttons synced with
  the guest page, row context menus (play, radio, download, go to
  artist/album, copy link), search suggestions panel (recent searches,
  recent plays, live suggestions), proper back-stack navigation, and an
  expanded-player close affordance (chevron/Esc/bar toggle). API result
  caching, startup cache warming, skeleton loading states, and scroll
  position preservation are also in.
- Phase 4 (done): loading skeletons, hover play overlays, custom search
  suggestions (recent searches with per-item delete, live suggestions,
  rich quick results), track-change toast, playback-speed control,
  now-playing equalizer bars, keyboard shortcuts (Space/K/J/L/M/N/P/Q,
  Ctrl+K, Esc), frameless window (caption buttons on Windows only;
  native traffic lights on macOS), audio settings (5-band EQ via a guest
  WebAudio graph, presets, limiter, fade-in, output device, skip-silence),
  custom queue (play-next/enqueue/drag reorder), mini-player mode, and an
  optional limusic-style mpv direct-playback engine (settings-selectable;
  the guest engine remains the fallback).

## History: YouTube Music account only

Playback history is unified on the signed-in **YouTube Music** listening
history (`FEmusic_history`); there is no local history store. The hidden
guest page does not reliably send the watch-history pingback, so the main
process registers each play explicitly with the signed-in WEB_REMIX
session (`TrackInfo.addToWatchHistory()` plus periodic watch-time
updates). Reading uses the raw `FEmusic_history` browse response (the
`FEhistory` feed is the main YouTube watch history, a different product).
Per-item deletion from the History page uses the item's menu feedback
token (`HISTORY_DELETE`). Signed-out use has no history/quick picks
falls back to the home feed.
- Phase 5: light mode. Packaging/binary bundling (bundled `yt-dlp`/`ffmpeg`,
  installer builds) is deliberately last, after the look and features are
  complete. Lightweight measures already applied: adblock engine cached to
  disk, adaptive state polling (500ms playing / 1000ms paused), static
  starfield, unused Chromium subsystems disabled. A full Tauri/Rust rewrite
  remains deferred (per-OS WebViews put the verified login/playback bridge
  at risk; the heavy part is the browser engine rendering YouTube Music,
  not the app language). The limusic-style mpv engine is implemented as a
  selectable alternative instead; synced lyrics currently come from LRCLIB
  when available, with plain Innertube lyrics as fallback.

The project folder is still named `aura-ytmusic` internally; the
product name is Lunar Music. Verification launches use
`scripts/verify-launch.sh`, which registers a temporary Hyprland window
rule so the window opens directly on workspace 5 (HDMI-A-1) without
stealing focus, then reloads the config to drop the rule. There is no
permanent window rule for Lunar Music.

## Run (dev)

```sh
npm install
npm start
```

First launch opens `music.youtube.com` in the background; log in there
(Browse mode) once — the session persists.

## Local API & CLI (`lunarctl`)

Enable **APIサーバー** in Settings and Lunar serves a Pear Desktop
compatible HTTP API on `http://127.0.0.1:26538/api/v1` (loopback only,
no auth — same trust model as the Pear plugin's local mode). Control
and state shapes mirror Pear's API Server plugin (`/song`, `/volume`,
`/repeat-mode`, `/shuffle`, `/like-state`, `/queue`, `/queue/next`,
`/seek-to`, `/switch-repeat`, …), so existing Pear tooling (status
widgets, Stream Deck, oh-my-posh segment) can talk to Lunar. Lunar
extensions: `GET /state`, `POST /play-song`, `POST /focus`.
Volume POST accepts `0–100` (Pear style) or a `0–1` fraction.

```sh
node tools/lunarctl.mjs status          # or: npm link && lunarctl status
node tools/lunarctl.mjs play YOASOBI 怪物   # search & play first hit
node tools/lunarctl.mjs volume 40
node tools/lunarctl.mjs queue add YOASOBI 群青
node tools/lunarctl.mjs repeat ALL
```

Port can be changed in Settings (or `LUNAR_API_PORT` for the CLI).

### Hum-to-search: not feasible today

YouTube's hum/sing search is a server-side Google ML service (audio →
melody fingerprint matched against the full catalog). There is no
public InnerTube endpoint for it (`youtubei.js` has none), and
fingerprint services such as AudD/Shazam identify *recordings*, not
humming. Reproducing it would require either Google's private service
or building a melody database for the whole catalog, so it is not
implemented. A recording button wired to a recognition API could be
added later as an experiment, with the caveat above.

## Windows distribution

A portable single-file build works on a friend's Windows PC with no
install and no prerequisites (Electron, yt-dlp and ffmpeg are bundled):

```sh
# fetch bundled download binaries (once; not committed to git)
mkdir -p build-resources/yt-dlp
curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe \
  -o build-resources/yt-dlp/yt-dlp.exe
curl -L https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip \
  -o /tmp/ffmpeg.zip
python3 -c "import zipfile; z=zipfile.ZipFile('/tmp/ffmpeg.zip'); \
  n=[x for x in z.namelist() if x.endswith('/bin/ffmpeg.exe')][0]; \
  open('build-resources/yt-dlp/ffmpeg.exe','wb').write(z.read(n))"

npx electron-builder --win portable --x64   # -> release/Lunar Music 0.1.0.exe
# or an NSIS installer instead:
npx electron-builder --win nsis --x64
```

Notes for whoever receives the exe:

- It is unsigned, so Windows SmartScreen shows "Windows protected your
  PC" — choose **More info → Run anyway**.
- First launch opens the official YouTube Music page in Browse mode;
  sign in there once (session persists in the app's profile folder).
- Downloads save under the user's Music folder (`LunarMusic`) by default.
- The portable build extracts itself to a temp folder on each launch;
  settings/history live in `%APPDATA%\lunar-music`.

Cross-built on Linux here and smoke-tested under Wine (guest page loads,
UI renders); not tested on a real Windows machine yet.

## Architecture

- `main.js` — Electron main process. Owns the window, a hidden
  `WebContentsView` (the official page), polling of playback state,
  adblocking, and the `yt-dlp` download subprocess.
- `preload.js` — `contextBridge` API exposed to the renderer.
- `renderer/` — our own (currently minimal) player UI.

Playback/search *data* can later be supplemented with InnerTube
(`youtubei.js`) without changing the renderer, because the renderer only
talks to the IPC surface in `preload.js`.

## Roadmap

- Per-platform bundled binaries + Windows portable/NSIS builds: done
  (see "Windows distribution"); macOS/Linux packaging untested.
- Code signing / notarization if distribution ever needs it.
