# Lazy Mixtape Maker Playlist Helper

A companion app for [Lazy Mixtape Maker](https://github.com/section9agent/Lazy-Mixtape-Maker). Pick songs from
**YouTube Music** or **your own files**, put them in order, and the helper builds one folder that Lazy Mixtape Maker
opens straight away, with the songs in your order.

There's a **desktop app** (Windows, macOS, Linux and Steam Deck) that does the downloading, and an **Android app** that
only plans: build the tracklist on your phone, send the session to your computer, and the desktop app does the rest.

## What you get

```
Neon Night Drive/
  01 - Kavinsky - Nightcall.mp3
  02 - Gunship - Tech Noir.flac
  03 - Carpenter Brut - Turbo Killer.mp3
  Neon Night Drive.m3u8          the order, as plain file names (the folder can move or go to a friend)
  Neon Night Drive.lmmhelper     the helper's session, to change the list later
```

- **YouTube songs** are saved as MP3 (320 kbps by default) with their cover art and tags.
- **Your own songs** in MP3, WAV, FLAC or M4A are copied as they are. Other types (OGG, OPUS, AAC, WMA…) become MP3,
  because those are the formats Lazy Mixtape Maker reads.
- **Build again** after changing the list: songs already in the folder are kept (even when their number changes), and
  songs you took off the list move into a `removed` folder instead of being deleted.

## Using it with Lazy Mixtape Maker

Press **Open in Lazy Mixtape Maker** after a build. The helper starts Lazy Mixtape Maker with the playlist, and it asks
how to mix and keeps the playlist's order. Save the mix there and you have a normal `.lmm` session.

(Why not write the `.lmm` file directly? A Lazy Mixtape Maker session holds its own analysis of every song: tempo,
key, where the intro and chorus are. Only Lazy Mixtape Maker can work that out, so the helper hands it a playlist.)

The first time, open **Settings** and use **Find it** to point at Lazy Mixtape Maker if the helper didn't find it.
You can also open the `.m3u8` yourself with Lazy Mixtape Maker's **Add playlist** button.

## Phone to computer

1. On the phone, search YouTube Music or add songs from the phone, and put them in order.
2. Press **Send to desktop** and send the `.lmmhelper` file to your computer (Drive, email, USB, whatever's easiest).
3. On the computer, **Open session**. YouTube songs download as normal. Songs that were on the phone are looked for in
   your **Music folders** (Settings) by artist, title and length: press **Find phone songs**. Anything not found can
   be picked by hand (click "not found") or removed.

The phone can add single YouTube song links. Album and playlist links work in the desktop app.

## Keeping YouTube working

YouTube changes often, which breaks downloaders. If searching or downloading stops working, open **Settings** and press
**Update YouTube downloader**: it fetches the newest yt-dlp.

Downloading from YouTube can go against YouTube's terms, except for music you own or have permission to use.

## Download

Builds come from GitHub Actions as a draft release (Actions tab → **Build apps** → Run workflow, or push a `v*` tag):

| System | File |
| --- | --- |
| Windows | `LMM-Playlist-Helper-<version>-win-x64.zip`: unzip, run `Lazy Mixtape Maker Playlist Helper.exe` |
| macOS (Apple silicon) | `…-mac-arm64.zip`. The app isn't signed: if macOS says it's damaged, run `xattr -cr "/Applications/Lazy Mixtape Maker Playlist Helper.app"` |
| Linux / Steam Deck | `…-linux-x86_64.AppImage` (make it executable and run), or the `.tar.gz` |
| Android | `…-android.apk`: allow installs from your browser or file manager, then open it |

## Building it yourself

```
npm install
npm run fetch-bin      # downloads yt-dlp and Deno into bin/ for this computer
npm start              # run from source
npm test
npm run dist           # package for this computer into dist/   (npm run dist:win on Windows)
```

Android (needs Node 24, JDK 21 and the Android SDK):

```
cd android-app
npm install
npm run sync
cd android && ./gradlew assembleDebug
```

## How it's put together

- `renderer/`: the screens, plain HTML/CSS/JS, shared by both apps.
- `shared/`: the session format, file naming and matching rules, and YouTube Music search parsing (also shared).
- `main/`: the desktop app (Electron): yt-dlp, ffmpeg, copying files, building the folder, starting Lazy Mixtape Maker.
- `renderer/platform-android.js` + `android-app/`: the Android app (Capacitor).

Coded by Claude & Emmanuel Hoachlander. GPL-3.0, like Lazy Mixtape Maker.
