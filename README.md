<p align="center">
  <img src="build/icon.png" alt="Lunar Music icon" width="112" height="112">
</p>

<h1 align="center">Lunar Music</h1>

<p align="center">
  Unofficial YouTube Music desktop client built with Electron.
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

> **Unofficial project.** Not affiliated with Google or YouTube.
> All artwork and metadata belong to their respective owners.

> **Successor:** Active development has moved to [Lunar Light Music](https://github.com/AYULAR/Lunar-Light-Music) (Rust + Tauri, much lighter). This Electron version is in maintenance mode — v0.4.0 below remains available for download.
> **後継プロジェクト:** 現在の開発はこちらです → [Lunar Light Music](https://github.com/AYULAR/Lunar-Light-Music)（Rust + Tauri、大幅に軽量）。このElectron版はメンテナンスモードとなり、下記の v0.4.0 が最終版としてダウンロードできます。

<p align="center">
  <img src="screenshots/player-dark.jpg" alt="Expanded player (dark theme)" width="860">
</p>

---

<a id="english"></a>

## English

### Why Lunar Music?

- **Direct Engine without loading the official web page**: Streams audio directly via SABR so playback uses less CPU and stays responsive even while gaming or multitasking, with automatic fallback to Guest Engine if a stream fails.
- **Tempo-preserving semitone pitch shifting & A-B repeat**: Built for ear training, karaoke, and practice (`Signalsmith Stretch` in Direct/Guest mode, `rubberband` in `mpv` mode).
- **Per-track lyrics timing offset & local-only stats**: Fine-tune synced lyrics per song and view listening history/charts stored strictly on your device.
- **Purpose-built glassmorphic UI**: Designed from scratch for desktop listening rather than injecting CSS into the YouTube Music website.

### Screenshots

<p align="center"><img src="screenshots/home-dark.jpg" alt="Home feed (dark theme)" width="860"></p>
<p align="center"><em>Home feed</em></p>

<p align="center"><img src="screenshots/theater.jpg" alt="Theater mode (light theme)" width="860"></p>
<p align="center"><em>Theater mode</em></p>

### Features

- **Playback & Audio**
  - Selectable playback engines: **Direct Engine** (SABR direct audio streaming without loading the YouTube Music web page), **Guest Engine** (hidden official page), and optional **`mpv` Engine**
  - Expanded player and full-screen theater mode
  - Real-time audio visualizer (bars / wave)
  - A-B repeat, playback speed, sleep timer, shuffle/repeat, like, and link sharing
  - Semitone pitch shifting without changing tempo (Signalsmith Stretch in Direct/Guest mode, rubberband in mpv mode)
  - 5-band EQ, loudness normalization, and silence skipping
- **Queue & Lyrics**
  - Editable queue (drag-and-drop reorder, play next, remove, clear)
  - Synced lyrics with click-to-seek and per-track timing offset
- **Library & Stats**
  - Home feed, quick picks, filtered search, artist/album/playlist pages, library, and YouTube Music history sync
  - Playlist creation/editing and library management
  - Local-only listening stats tab (play counts, listening time, hourly/weekday charts, top tracks/artists)
- **Integrations & UI**
  - Discord Rich Presence (Listening status, track link, seek sync)
  - Pear-compatible local HTTP API (`127.0.0.1:26538`) and `lunarctl` CLI
  - Track downloads via `yt-dlp`, ad blocking
  - Light/dark themes with artwork-based accent colors, low-power mode, disk cache, and remappable shortcuts (`?`)

### Download

Prebuilt binaries for Windows (NSIS installer & portable), macOS, and Linux are available on [GitHub Releases](https://github.com/AYULAR/Lunar-Music/releases).

> Windows builds are unsigned. If SmartScreen appears, select **More info → Run anyway**.

On first launch, you can sign in to YouTube Music in Browse mode to sync your library and history. Playback also works without signing in.

### Run from source

Requires Node.js 20+:

```sh
npm install
npm start
```

### Local API & CLI

Enabling **API server** in Settings starts a Pear-compatible HTTP API at `127.0.0.1:26538` (with Host header validation and optional `apiToken` / `LUNAR_API_TOKEN` Bearer auth). A CLI tool is included in `tools/lunarctl.mjs`:

```sh
node tools/lunarctl.mjs status
node tools/lunarctl.mjs play YOASOBI 怪物
```

### Architecture

Lunar Music pairs a custom Electron renderer UI backed by InnerTube (`youtubei.js`) with three selectable playback engines in Settings:

- **Direct Engine**: streams Opus audio directly via `youtubei.js` + `googlevideo` (`SabrStream`) with on-demand PO Token minting (`bgutils-js`), playing through MSE and WebAudio (with EQ, pitch shifting, loudness normalization, and visualizer) without loading the YouTube Music web app.
- **Guest Engine**: runs a hidden `music.youtube.com` view for playback and sign-in.
- **`mpv` Engine**: delegates playback to an external `mpv` process.

Signed-in browsing data and listening history sync run via InnerTube (`youtubei.js`).

### Benchmark (Measured)

Measured on Linux `7.3.6-arch1-2` (x64, AMD Ryzen 7 8840U) playing the same track (`by4SYYWlhEs`) via [`scripts/benchmark.mjs`](scripts/benchmark.mjs):

| Client / Engine | Startup (s) | Idle RAM (MB, VmRSS sum) | Playback RAM +30s (MB, VmRSS sum) | Playback CPU (%) | Processes |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Lunar Music (Direct Engine)** | 0.88 | 1,367.1 | 1,456.3 | **9.4%** | 10 |
| **Lunar Music (Guest Engine)** | **0.35** | 1,929.1 | 1,746.1 | 14.9% | 10 |
| **Pear Desktop (v3.12.1)** | 1.19 | 1,422.1 | 1,408.9 | 15.4% | 9 |

> Notes: RAM values are the sum of `VmRSS` across the Electron process tree (which includes shared Chromium pages across child processes). In Direct Engine mode, Lunar Music avoids loading the official YouTube Music web app, reducing playback CPU usage by ~39% vs Pear Desktop in this measurement. Reproduce with `node scripts/benchmark.mjs`.

### Development

```sh
npm run check   # syntax check
npm test        # unit & invariant tests
```

Release builds are generated by `.github/workflows/release.yml` when pushing a `v*` tag.

---

<a id="ja"></a>

## 日本語

Electron 製の非公式 YouTube Music デスクトップクライアントです。独自のガラス調 UI を備え、設定から「ダイレクトエンジン（SABR 直接再生）」「ゲストエンジン（公式ページ経由）」「外部 `mpv`」の 3 つの再生方式を切り替えられます。

### Lunar Music の特徴

- **公式 Web ページを読み込まない Direct Engine**: SABR で音声のみを直接ストリーミングするため CPU 負荷が低く、ゲーム中や作業中でも軽快に動作します（再生エラー時の Guest Engine 自動フォールバックにも対応）。
- **テンポ維持の半音キー（ピッチ）変更 & A-B リピート**: 耳コピや歌の練習にそのまま使えます（Direct/Guest では `Signalsmith Stretch`、`mpv` では `rubberband` を採用）。
- **曲ごとの歌詞タイミング微調整 & ローカル完結の統計タブ**: 同期歌詞のズレを曲ごとに保存でき、再生統計は端末内のみで集計されます。
- **最初から設計されたガラス調 UI**: 公式サイトへの CSS 後付けではなく、デスクトップ専用に組み上げたプレイヤー体験を提供します。

> **非公式プロジェクトです。** Google / YouTube とは関係ありません。ジャケット画像やメタデータの権利は各権利者に帰属します。

### スクリーンショット

冒頭がダークテーマの拡大プレイヤー、以下がホーム画面（ダーク）とシアターモード（ライト）です。

<p align="center"><img src="screenshots/home-dark.jpg" alt="ホーム画面（ダーク）" width="860"></p>
<p align="center"><img src="screenshots/theater.jpg" alt="シアターモード（ライト）" width="860"></p>

### 主な機能

- **再生・オーディオ**
  - 3種類の再生エンジン切り替え（ダイレクト / ゲスト / 外部 `mpv`）
  - 拡大プレイヤー / シアターモード
  - リアルタイムオーディオビジュアライザー（バー / 波形）
  - A-B リピート、再生速度変更、スリープタイマー、シャッフル / リピート、高評価、URL 共有
  - テンポを維持した半音単位のキー（ピッチ）変更
  - 5バンドイコライザー、ラウドネス正規化、無音スキップ
- **キュー・歌詞**
  - ドラッグ並べ替え・次に再生・削除・クリアに対応したキュー
  - 同期歌詞（行クリックでのシーク・曲ごとのタイミング微調整対応）
- **ライブラリ・統計**
  - ホーム / クイックピック / フィルタ付き検索 / アーティスト・アルバム・プレイリスト詳細 / ライブラリ / YouTube Music 履歴同期
  - プレイリストの作成・編集・ライブラリ追加/削除
  - ローカル集計の統計タブ（再生時間・再生回数・時間帯/曜日グラフ・よく聴いた曲/アーティスト）
- **連携・その他**
  - Discord Rich Presence（再生中表示・曲リンク・シーク追従）
  - Pear 互換ローカル HTTP API（`127.0.0.1:26538`）と `lunarctl` CLI
  - `yt-dlp` によるダウンロード、広告ブロック
  - ジャケット連動アクセント付きのライト/ダークテーマ、軽量モード、ディスクキャッシュ、キーバインド変更（`?` で一覧表示）

### ダウンロード

Windows（インストーラー / ポータブル）、macOS、Linux 向けビルドを [GitHub Releases](https://github.com/AYULAR/Lunar-Music/releases) で配布しています。

> Windows 版は未署名のため、SmartScreen の警告が出た場合は「詳細情報 → 実行」から起動してください。

初回起動時は Browse モードから公式ページにログインすることでライブラリや履歴を同期できます（未ログインのまま再生することも可能です）。

### ソースからの実行

Node.js 20 以上が必要です。

```sh
npm install
npm start
```

### ローカル API と CLI

設定で「APIサーバー」を有効にすると、`127.0.0.1:26538` で Pear 互換のローカル API を利用できます（Host ヘッダー検証および任意の `apiToken` / `LUNAR_API_TOKEN` Bearer 認証に対応）。

```sh
node tools/lunarctl.mjs status
node tools/lunarctl.mjs play YOASOBI 怪物
```

### 仕組み

InnerTube（`youtubei.js`）で曲情報やプレイリストを取得し、カスタム UI を描画しています。再生エンジンは設定から以下を選べます。

- **ダイレクトエンジン**: `youtubei.js` と `googlevideo`（`SabrStream`）、オンデマンドの PO Token 発行（`bgutils-js`）を使って Opus 音声だけを直接受信し、MSE + WebAudio で再生します。重い公式 Web ページを読み込まずにイコライザーやキー変更、ビジュアライザーを利用できます。
- **ゲストエンジン**: 非表示の `music.youtube.com` ページで認証と再生を処理します。
- **`mpv` エンジン**: 外部の `mpv` プロセスに再生を委任します。

ログイン時のライブラリ取得や YouTube Music 公式の再生履歴同期も InnerTube 経由で行います。

### ベンチマーク（実測値）

同一環境（Linux `7.3.6-arch1-2` x64 / AMD Ryzen 7 8840U）・同一楽曲（`by4SYYWlhEs`）を [`scripts/benchmark.mjs`](scripts/benchmark.mjs) で実測した結果です。

| クライアント / エンジン | 起動時間 | アイドル時メモリ（VmRSS合計） | 再生30秒後メモリ（VmRSS合計） | 再生時 CPU | プロセス数 |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Lunar Music (Direct Engine)** | 0.88秒 | 1,367.1 MB | 1,456.3 MB | **9.4%** | 10 |
| **Lunar Music (Guest Engine)** | **0.35秒** | 1,929.1 MB | 1,746.1 MB | 14.9% | 10 |
| **Pear Desktop (v3.12.1)** | 1.19秒 | 1,422.1 MB | 1,408.9 MB | 15.4% | 9 |

> ※ メモリ値はプロセスツリー全体の `VmRSS` 合計（子プロセス間の Chromium 共有メモリを含む）です。Direct Engine では公式 Web ページを読み込まないため、この実測では再生時 CPU 使用率が Pear Desktop 比で約 39% 低くなっています。再現手順: `node scripts/benchmark.mjs`

### 開発

```sh
npm run check   # 構文チェック
npm test        # ユニット・契約テスト
```

リリースビルドは `v*` タグのプッシュをトリガーに GitHub Actions で自動生成されます。
