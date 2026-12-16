<p align="center">
  <img src="build/icon.png" alt="Lunar Music icon" width="112" height="112">
</p>

<h1 align="center">Lunar Music</h1>

<p align="center">
  <strong>A cozy little YouTube Music player for your desktop.</strong><br>
  Big artwork, an editable queue, lyrics that follow along, and a visualizer that dances to the music.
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
> All artwork and metadata belong to their respective owners.

<p align="center">
  <img src="screenshots/player-dark.jpg" alt="Expanded player (dark theme)" width="860">
</p>

---

<a id="english"></a>

## English

### Screenshots

<p align="center"><img src="screenshots/home-dark.jpg" alt="Home feed (dark theme)" width="860"></p>
<p align="center"><em>Home feed</em></p>

<p align="center"><img src="screenshots/theater.jpg" alt="Theater mode (light theme)" width="860"></p>
<p align="center"><em>Theater mode — just the song, big and alone</em></p>

### Features

**The player**

- Big artwork, big vibes — plus a theater mode made for your second monitor
- A live visualizer that dances along (bars or waves, tune it your way)
- Loop your favorite part with A-B repeat — the range shows right on the seek bar
- Change the key in whole semitones, tempo untouched
- Sleep timer, speed, shuffle/repeat, likes, and a share button that copies the link

**Queue & lyrics**

- A queue you can actually edit: drag songs around, play next, remove, clear
- Synced lyrics with the current line lit up as it plays

**Finding music**

- Home feed, quick picks, and search that puts the exact artist + title match first
- Artist, album and playlist pages, your library, and your real YouTube Music history
- Manage your own playlists, and save other people's to your library

**Sound & extras**

- 5-band EQ, downloads built in (Windows), ad filtering, and a local API + CLI (`lunarctl`) for your widgets
- Optional Discord Rich Presence with your own app ID

**Make it yours**

- Dark/light themes that tint themselves from the artwork
- Remappable keyboard shortcuts — press `?` in the app for the list
- A tiny moon-phase widget in the sidebar, a startup splash, and resume right where you left off (paused, no blasting surprise audio)

### Download

Latest builds are on [GitHub Releases](https://github.com/AYULAR/Lunar-Music/releases) for Windows (installer + portable), macOS and Linux.

> Windows builds are unsigned: when SmartScreen warns, choose **More info → Run anyway**.

First launch opens the official YouTube Music page in Browse mode — sign in once and it sticks. Playback works without an account; sign-in is only for library/history sync.

### Run from source

Needs Node.js 20+:

```sh
npm install
npm start
```

### Local API & CLI

Turn on **API server** in Settings and Lunar serves a Pear-compatible local API on `127.0.0.1:26538` — handy for status bars, Stream Deck buttons, and the like. There's also a small CLI:

```sh
node tools/lunarctl.mjs status
node tools/lunarctl.mjs play YOASOBI 怪物
```

### Under the hood

Electron app. The recommended setup is the guest engine: a hidden official YouTube Music page handles login and playback, while our own UI (search, library, queue, lyrics) sits on top powered by InnerTube data. There's also an optional mpv engine in Settings for lightweight direct streaming — nice to tinker with, but guest is the way it's meant to be used.

### Development

```sh
npm run check   # syntax-check the sources
```

Release builds come from `.github/workflows/release.yml` on `v*` tags.

---

<a id="ja"></a>

## 日本語

こんにちは！Lunar Musicは、YouTube Musicをデスクトップでもっと気持ちよく聴くための非公式クライアントです。実際のYouTube Musicページを裏側で再生しながら、独自のUIで検索・ライブラリ・キュー・歌詞などを楽しめます。

> **非公式のファンメイドプロジェクトです。** Google / YouTube とは関係ありません。ジャケットやメタデータの権利はそれぞれの権利者に帰属します。

### スクリーンショット

上の画像がダークテーマの拡大プレイヤーです。こちらはホーム画面（ダーク）とシアターモード（ライト）です。

<p align="center"><img src="screenshots/home-dark.jpg" alt="ホーム画面（ダーク）" width="860"></p>
<p align="center"><img src="screenshots/theater.jpg" alt="シアターモード（ライト）" width="860"></p>

### 機能

**プレイヤー**

- ジャケット大きめの拡大プレイヤーと、サブモニター向けのシアターモード
- 曲に合わせて踊るビジュアライザー（バー／波形、好みに合わせて調整できます）
- 好きな部分だけ繰り返すA-Bリピート。区間はシークバーに表示されます
- 半音刻みのキー変更。速度はそのまま変わりません
- スリープタイマー、再生速度、シャッフル/リピート、いいね、リンクをコピーする共有ボタン

**キュー・歌詞**

- 並べ替えもできる編集可能なキュー（次に再生、削除、移動、クリア、ドラッグ並べ替え）
- 同期歌詞。再生中の行がハイライトされます

**音楽を探す**

- ホームフィードとクイックピック
- フィルタ付き検索。アーティスト名＋曲名の完全一致を優先表示し、最近の検索は1件ずつ消せます
- アーティスト/アルバム/プレイリストのページ、ライブラリ、そして実際のYouTube Music再生履歴
- 自分のプレイリストの作成・編集、他人のプレイリストをライブラリに追加

**音・その他**

- 5バンドEQ、ダウンロード機能（Windows）、広告ブロック
- ローカルAPIとCLI（`lunarctl`）で、ステータスバーやStream Deckから操作できます
- Discord Rich Presence（任意。自分のDiscordアプリIDを使います）

**カスタマイズ**

- ジャケットの色に合わせたダーク/ライトテーマ
- キーボードショートカットは全て変更可能（アプリで `?` を押すと一覧が出ます）
- サイドバーの月齢表示、起動スプラッシュ、前回聴いていた場所から一時停止状態で再開

### ダウンロード

最新版は [GitHub Releases](https://github.com/AYULAR/Lunar-Music/releases) からどうぞ。Windows（インストーラー版＋ポータブル版）、macOS、Linux向けビルドがあります。

> Windows版は未署名です。SmartScreenの警告が出たら「詳細情報 → 実行」を選んでください。

初回はBrowseモードで公式ページが開くので、そこで一度ログインすればOKです。ログインしなくても再生できます（必要なのはライブラリや履歴の同期だけです）。

### ソースから実行

Node.js 20以上が必要です。

```sh
npm install
npm start
```

### ローカルAPIとCLI

設定で「APIサーバー」を有効にすると、`127.0.0.1:26538` でPear互換のローカルAPIが使えます。

```sh
node tools/lunarctl.mjs status
node tools/lunarctl.mjs play YOASOBI 怪物
```

### 仕組み

Electronアプリです。おすすめはゲストエンジンで、非表示の公式YouTube Musicページでログインと再生を行い、その上に独自UIを重ねています。カタログデータはInnerTubeから取得しています。軽量な直接再生を試したい方向けに、設定からmpv再生エンジンへも切り替えられます。

### 開発

```sh
npm run check   # ソースの構文チェック
```

リリースビルドは `v*` タグでGitHub Actionsが生成します。

---

<p align="center"><em>Lunar Music — unofficial YouTube Music desktop client</em></p>
