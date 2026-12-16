<p align="center">
  <img src="build/icon.png" alt="Lunar Music icon" width="112" height="112">
</p>

<h1 align="center">Lunar Music</h1>

<p align="center">
  <strong>An unofficial YouTube Music desktop client with a moonlit-glass design.</strong><br>
  A custom UI layered over the real YouTube Music page — artwork-first playback,
  an editable queue, synced lyrics, a live visualizer, and more, all in one window.
</p>

<p align="center">
  <a href="https://github.com/AYULAR/Lunar-Music/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/AYULAR/Lunar-Music?style=flat-square"></a>
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square">
  <img alt="Platforms: Windows / macOS / Linux" src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey?style=flat-square">
  <img alt="Built with Electron" src="https://img.shields.io/badge/built%20with-Electron-47848f?style=flat-square">
</p>

<p align="center">
  <a href="#english">English</a> | <a href="#ja">日本語</a>
</p>

> **Unofficial fan project.** Not affiliated with Google or YouTube.
> YouTube Music and YouTube are trademarks of Google LLC.
> All artwork, titles and metadata belong to their respective owners.

<p align="center">
  <img src="screenshots/player-dark.jpg" alt="Expanded player (dark theme)" width="860">
</p>

---

<a id="english"></a>

## English

### Screenshots

<p align="center"><img src="screenshots/home-dark.jpg" alt="Home feed (dark theme)" width="860"></p>
<p align="center"><em>Home feed (dark theme)</em></p>

<p align="center"><img src="screenshots/theater.jpg" alt="Theater mode (light theme)" width="860"></p>
<p align="center"><em>Theater mode — the expanded player, alone and large (light theme)</em></p>

### Features

**Player**

- Artwork-first expanded player that follows each thumbnail's own aspect ratio, plus a **theater mode** that presents the current song large and alone — made for a second monitor
- Cava-style **audio visualizer** (bars or wave) with presets and fine controls for intensity, sensitivity, response, contrast, ceiling, bar size/count, and accent / gaming / custom colors
- **A-B section repeat** with the range shown on the seek bar (press once for A, again for B, again to clear; seeking outside the range also clears it)
- **Pitch / key change** in whole semitones (±12). In the default guest engine the pitch is shifted on our side of the audio path so the tempo stays put; the mpv engine shifts pitch natively
- Sleep timer (minutes, with fade-out pause, or end of track), speed control, shuffle/repeat (with repeat-one badge), like sync, OS media keys (optional), and a share button that copies the track's YouTube link

**Queue & lyrics**

- One unified, editable queue: play-next inserts into the generated queue and keeps your place; remove, move-to-front, clear, and **drag to reorder** — including the current and already-played rows
- Synced lyrics with active-line highlighting and auto-scroll (LRCLIB when available, YouTube Music lyrics as fallback)
- Queue/lyrics side panels that slide in and out

**Discovery & library**

- Home feed with infinite scroll and quick picks
- Search with filter chips, rich suggestions, recent searches (with per-item delete) and recent plays; exact "artist + title" matches surface first
- Artist / album / playlist pages, library, and playback history unified on your signed-in YouTube Music account history (with per-item deletion)
- Your own playlists: create, rename, describe, add/remove tracks, delete — and save other people's playlists to your library

**Audio & extras**

- 5-band EQ with presets, preamp, limiter, fade-in, skip-silence, and output-device selection
- Downloads powered by bundled `yt-dlp` + `ffmpeg` (Windows builds)
- Ad filtering on the built-in browser engine
- Optional Discord Rich Presence (bring your own Discord application ID)
- Local HTTP API (`/api/v1`, Pear Desktop compatible) and the bundled `lunarctl` CLI

**Customization**

- Dark / light / OS-following themes with artwork-driven accent colors
- Keyboard shortcuts are fully remappable (press `?` in the app for the list, then "change keys" there)
- Startup splash, moon-phase sidebar widget, ambient clock toggle, and playback resume (track, position and queue restored, paused)

### Download

Grab the latest build from [GitHub Releases](https://github.com/AYULAR/Lunar-Music/releases) — Windows (installer + portable), macOS, and Linux builds are produced by GitHub Actions.

> Windows builds are unsigned: when SmartScreen warns, choose **More info → Run anyway**.

On first launch the app opens the official YouTube Music page in Browse mode — sign in there once and the session persists. Playback works without signing in; sign-in is only needed for library/history features.

### Run from source

Requires Node.js 20 or newer.

```sh
npm install
npm start
```

Optional: an alternative **mpv playback engine** can be selected in Settings (requires `mpv` on your PATH). The default guest engine plays through the hidden official page.

### Local API & CLI

Enable **API server** in Settings and Lunar serves a Pear Desktop–compatible HTTP API on `http://127.0.0.1:26538/api/v1` (loopback only, no auth), so existing widgets and tools (Stream Deck, oh-my-posh segments, status bars) can talk to it. Lunar extensions: `GET /state`, `POST /play-song`, `POST /focus`.

```sh
node tools/lunarctl.mjs status              # now playing / state
node tools/lunarctl.mjs play YOASOBI 怪物    # search & play the first hit
node tools/lunarctl.mjs volume 40
node tools/lunarctl.mjs queue add YOASOBI 群青
```

### Architecture

- `main.js` — Electron main process. Owns the window and a hidden `WebContentsView` running the official `music.youtube.com` page (login + playback), polls playback state, serves catalog data via InnerTube (`youtubei.js`, `WEB_REMIX`), handles downloads, the local API, and Discord IPC.
- `preload.js` — the `window.lunar` bridge between main and renderer.
- `renderer/` — the custom UI (player, search, library, queue, lyrics, settings).

Playback history is unified on your signed-in **YouTube Music** account history (`FEmusic_history`); the main process registers each play explicitly because the hidden guest page's own history ping is unreliable.

### Development

```sh
npm run check   # syntax-check main / preload / renderer
npm start       # run in dev mode
```

Release builds are produced by `.github/workflows/release.yml` on `v*` tags (electron-builder). Windows builds bundle `yt-dlp`/`ffmpeg` from `build-resources/yt-dlp/` (see the workflow for the fetch steps).

---

<a id="ja"></a>

## 日本語

### 概要

Lunar Musicは、YouTube Musicをデスクトップで使うための非公式クライアントです。実際の `music.youtube.com` ページを裏側で再生しながら、検索・ライブラリ・キュー・歌詞・設定を独自の「ムーンライトグラス」UIで提供します。ジャケットを中心にした再生画面、編集できるキュー、同期歌詞、ビジュアライザーなどを備えています。

> **非公式のファンメイドプロジェクトです。** Google / YouTube とは関係ありません。「YouTube Music」「YouTube」は Google LLC の商標です。ジャケットやメタデータの権利はそれぞれの権利者に帰属します。

### 機能

**プレイヤー**

- サムネイル本来のアスペクト比に沿った拡大プレイヤーと、サブモニター向けに現在の曲だけを大きく表示する**シアターモード**
- cava風**オーディオビジュアライザー**（バー／波形、プリセット、強さ・感度・応答速度・コントラスト・上限・バーの太さ/高さ/本数、アセント／ゲーミング／カスタムカラー）
- シークバーに区間を表示する**A-B区間リピート**（1回でA、もう1回でB、もう1回で解除。区間外へのシークでも解除）
- **音程（キー）変更**（±12半音・半音刻み）。ゲストエンジンではこちらの音声処理で音程だけを変え、速度は変わりません。mpvエンジンでは標準機能で音程のみを変更します
- スリープタイマー（分指定はフェードアウトして一時停止／曲の終わりまで）、再生速度、シャッフル/リピート（1曲リピートバッジ付き）、いいね同期、OSメディアキー（任意）、曲のYouTubeリンクをコピーする共有ボタン

**キュー・歌詞**

- 統合された編集可能なキュー：「次に再生」は生成済みキューに挿入されて再生位置が続きます。削除・先頭へ移動・すべて削除、そして**ドラッグ並べ替え**（再生中・再生済みの行も移動可能）
- 同期歌詞（LRCLIBがある場合はそちら、なければYouTube Musicの歌詞）＋アクティブ行ハイライトと自動スクロール
- 横からスライドインするキュー/歌詞サイドパネル

**探索・ライブラリ**

- 無限スクロール対応のホームフィードとクイックピック
- フィルタチップ、候補表示、最近の検索（1件ずつ削除可能）・最近再生を含む検索。「アーティスト名＋曲名」の完全一致は先頭に表示
- アーティスト/アルバム/プレイリストの各ページ、ライブラリ、サインイン中のYouTube Musicアカウント履歴に統一した再生履歴（1件ずつ削除可能）
- 自分のプレイリストの作成・名前変更・説明文・曲の追加/削除・削除。他人のプレイリストをライブラリに追加することも可能

**オーディオ・その他**

- 5バンドEQ（プリセット）、プリアンプ、リミッター、フェードイン、無音スキップ、出力デバイス選択
- 内蔵の `yt-dlp` + `ffmpeg` によるダウンロード（Windows版）
- 内蔵ブラウザエンジンでの広告ブロック
- Discord Rich Presence（任意。自分のDiscordアプリケーションIDを使用）
- ローカルHTTP API（`/api/v1`、Pear Desktop互換）と同梱CLI `lunarctl`

**カスタマイズ**

- ダーク/ライト/OS追随テーマと、ジャケット由来のアクセントカラー
- キーボードショートカットは全て変更可能（アプリ内で `?` を押して一覧を開き、そこから設定）
- 起動スプラッシュ、サイドバーの月齢表示、時計表示のオンオフ、再生状態の復元（曲・位置・キューを一時停止状態で復元）

### ダウンロード

最新版は [GitHub Releases](https://github.com/AYULAR/Lunar-Music/releases) から入手できます（Windowsインストーラー版＋ポータブル版、macOS版、Linux版をGitHub Actionsでビルドしています）。

> Windows版は未署名のため、SmartScreenの警告が出たら「詳細情報 → 実行」を選んでください。

初回起動時はBrowseモードで公式のYouTube Musicページが開きます。そこで一度ログインすればセッションが保持されます。ログインしなくても再生は可能で、ログインが必要なのはライブラリや履歴の同期機能のみです。

### ソースから実行

Node.js 20 以上が必要です。

```sh
npm install
npm start
```

任意：設定から代替の **mpv再生エンジン** に切り替えられます（`mpv` がPATHにある必要があります）。デフォルトは公式ページを使うゲストエンジンです。

### ローカルAPIとCLI

設定で「APIサーバー」を有効にすると、Pear Desktop互換のHTTP APIが `http://127.0.0.1:26538/api/v1`（ループバックのみ、認証なし）で提供され、既存のウィジェットやツール（Stream Deck、oh-my-poshのセグメント、ステータスバーなど）から操作できます。Lunar独自の拡張として `GET /state`、`POST /play-song`、`POST /focus` があります。

```sh
node tools/lunarctl.mjs status              # 再生状態の確認
node tools/lunarctl.mjs play YOASOBI 怪物    # 検索して1曲目を再生
node tools/lunarctl.mjs volume 40
node tools/lunarctl.mjs queue add YOASOBI 群青
```

### アーキテクチャ

- `main.js` — Electronメインプロセス。ウィンドウと公式ページ（`music.youtube.com`）を読み込む非表示の `WebContentsView` を持ち、再生状態のポーリング、InnerTube（`youtubei.js` / `WEB_REMIX`）によるカタログ取得、ダウンロード、ローカルAPI、Discord IPCを担当します。
- `preload.js` — メインとレンダラーをつなぐ `window.lunar` ブリッジ。
- `renderer/` — 独自UI（プレイヤー、検索、ライブラリ、キュー、歌詞、設定）。

再生履歴はサインイン中の **YouTube Music** アカウント履歴（`FEmusic_history`）に統一されています。非表示ゲストページからの履歴通知が不安定なため、メイン側で明示的に登録しています。

### 開発

```sh
npm run check   # main / preload / renderer の構文チェック
npm start       # 開発モードで起動
```

リリースビルドは `v*` タグで `.github/workflows/release.yml` がelectron-builderで生成します。Windows版に同梱する `yt-dlp` / `ffmpeg` は `build-resources/yt-dlp/` に配置します（取得手順はワークフローを参照）。

---

<p align="center"><em>Lunar Music — unofficial YouTube Music desktop client</em></p>
