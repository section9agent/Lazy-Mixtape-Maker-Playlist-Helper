# Lazy Mixtape Maker Playlist Helper

A companion app for [Lazy Mixtape Maker](https://github.com/section9agent/Lazy-Mixtape-Maker). Pick songs and music
videos from **YouTube Music**, **Spotify playlists** or **your own files**, hear a preview, put them in order, and the helper builds one folder that Lazy Mixtape Maker
opens straight away, with the songs in your order.

There's a **desktop app** (Windows, macOS, Linux and Steam Deck) that does the downloading, and an **Android app** that
only plans: build the tracklist on your phone, send the session to your computer, and the desktop app does the rest.

## What you get

```
Neon Night Drive/
  01 - Kavinsky - Nightcall.mp3
  02 - Gunship - Tech Noir.flac
  03 - Carpenter Brut - Turbo Killer.mp4      a music video stays a video
  Neon Night Drive.m3u8          the order, as plain file names (the folder can move or go to a friend)
  Neon Night Drive.lmmhelper     the helper's session, to change the list later
```

- **YouTube songs** are saved as MP3 (320 kbps by default) or FLAC (Settings), with their cover art and tags.
  FLAC keeps YouTube's sound without squeezing it a second time, but it can't add back detail YouTube already
  dropped, and the files are about three times bigger.
- **YouTube music videos** (official videos, live clips, fan uploads) are saved as MP4 video, up to 1080p, so Lazy
  Mixtape Maker can show the picture. Settings can turn that off and keep only their sound. The helper tells songs
  from videos the way YouTube Music does ("Song" or "Video"), and asks YouTube when it isn't sure.
- **Your own songs and music videos** in MP3, WAV, FLAC, M4A, MP4, MKV, MOV, WEBM, AVI or M4V are copied as they
  are. Other types (OGG, OPUS, AAC, WMA…) become MP3, because those are the formats Lazy Mixtape Maker reads.
- **Build again** after changing the list: songs already in the folder are kept (even when their number changes).
  Songs you took off the list are deleted from the folder when they can be got again (YouTube songs download again,
  and your own songs are still where they always were). Only a song whose folder copy is the one copy left (a phone
  song, say) moves into a `removed` folder instead, so nothing is lost.

## Links you can paste (both apps)

- A **YouTube or YouTube Music** song, **playlist** or **album** link. Long playlists are read page by page.
  Radio mixes and "Liked songs" are made per person by YouTube, so they can't be read.
- A **Spotify** playlist, album or song link. Spotify doesn't let other apps download, so each song is looked up on
  YouTube Music by artist, title and length (remixes, live and cover versions are avoided unless the title says so).
  Songs with no good match are listed in the log instead of guessed.

## Previews

Press **▶** next to a song, in the search results or in the tracklist, to hear it first.

- **Desktop:** your files play where they are (music videos show their picture). Types the window can't play, like
  AVI or WMA, get a quick MP3 copy to listen to. YouTube songs are fetched as a small temporary copy, kept for a
  while so they start at once next time.
- **Phone:** songs from the phone play from the phone. YouTube songs play in YouTube's own player. A few videos are
  blocked from playing inside other apps by their owners; the **YouTube Music** button opens them there.

## Using it with Lazy Mixtape Maker

Press **Open in Lazy Mixtape Maker** after a build. The helper starts Lazy Mixtape Maker with the playlist, and it asks
how to mix and keeps the playlist's order. Save the mix there and you have a normal `.lmm` session.

(Why not write the `.lmm` file directly? A Lazy Mixtape Maker session holds its own analysis of every song: tempo,
key, where the intro and chorus are. Only Lazy Mixtape Maker can work that out, so the helper hands it a playlist.)

The first time, open **Settings** and use **Find it** to point at Lazy Mixtape Maker if the helper didn't find it.
You can also open the `.m3u8` yourself with Lazy Mixtape Maker's **Add playlist** button.

## Changing a mix made in Lazy Mixtape Maker

**Open session** also opens a `.lmm` project saved by Lazy Mixtape Maker. Its songs show up marked **MIX**. Add songs
from YouTube Music or your files, take songs out, drag them into a new order, then press **Save to project**.

- Before saving, the helper warns that the mix will change: Lazy Mixtape Maker re-plans what it chose by itself
  (tempos, blends, AI effects), mostly around the songs you added, removed or moved.
- Your own changes on the other songs stay: start and end points you set, transitions you picked between songs that
  are still next to each other, effects you added, "no vocals", video settings and covers.
- The helper doesn't re-plan anything itself. It uses Lazy Mixtape Maker's own command line (`edit ... add` to
  analyse a new song, `edit ... replan` after the tracks are in the new order), so the result is the same as making
  the changes in Lazy Mixtape Maker. That's why Lazy Mixtape Maker has to be installed and set in **Settings**.
- A copy of the project is saved beside it first (`My Mix.backup-<date>.lmm`). If anything goes wrong, the project
  is put back exactly as it was. Only the newest backup is kept; older ones from earlier saves are deleted.
- New YouTube songs are saved in the project's `songs` folder. Your own files are copied there too when the project
  keeps its songs there (Lazy Mixtape Maker's "copy songs into the project" setting); otherwise they're used where
  they are.
- Close the project in Lazy Mixtape Maker before saving, or it could save over the changes.
- The project's songs are found like Lazy Mixtape Maker finds them: by the path saved in the project, then by
  searching the project's folder (its `songs` folder first) for the same file under any name.

On the phone, **Open session** reads a `.lmm` you copied there, lets you plan the same changes, and
**Save pack** carries them to the computer. The desktop app asks where the project is, then you press **Save to project**.

When the computer opens a pack (or session) planned on the phone, **the phone's list wins**:

- Each song is found in the project file on the computer by its track, or, if that file is an older copy or a mix
  made again in Lazy Mixtape Maker, by its song, file name, or artist and title.
- A song the project file doesn't have is added from the pack, never dropped.
- Songs you took out on the phone stay out. If the project on the computer has songs that aren't in your list, the
  app names them and asks before putting them back.
- If the project file looks like an older copy or a different project, or is one of the helper's backup files, the
  app says so first and lets you pick another file.
- Opening a pack never changes the pack. Nothing changes the project until you press **Save to project**.

## Song info and vocals

Every song in the tracklist has a **✎** button, on both apps. It opens the same song info Lazy Mixtape Maker has:

- **Cover**: the cover inside the song file (the default), **Choose picture** for one of your own, or **No cover**.
  Pictures are shrunk to fit 600×600 and saved as JPEG, the way Lazy Mixtape Maker keeps them.
- **Title** and **Artist**. Leaving the title empty keeps the old one, as in Lazy Mixtape Maker.
- **Remove vocals**: Lazy Mixtape Maker plays the song without its singer. It needs the song split into parts for that
  (the Stems download in Lazy Mixtape Maker) and does the split the first time it plays the song.
- **Find info online** looks the song up in Apple Music's and Deezer's catalogues and lists the closest matches with
  their covers, best first. Nothing changes until you press **Use this** on the right one, and nothing is kept until
  you press **Save**. Cover pictures are only downloaded from those catalogues' own picture servers.

Edited songs show their cover in the list and a pink ✎. Where the info goes:

- **Sessions and song packs** keep it all, cover pictures included (in the pack's `covers` folder), so what you set on
  the phone arrives on the computer.
- **The built folder**: the title, artist and cover are written into the copies in the folder (your own files are never
  changed), so Lazy Mixtape Maker reads them when it opens the playlist. MP3, FLAC and M4A get the cover; WAV and
  videos get the title and artist only (Lazy Mixtape Maker uses a frame of a video as its cover anyway).
- **Remove vocals** and covers on WAV files can't travel in a playlist. So after you've opened the folder in Lazy
  Mixtape Maker and saved the mix, press **Put song info into a saved mix…** (desktop) and pick that `.lmm`: the helper
  puts every song's info and vocals setting into it the way Lazy Mixtape Maker stores them, after a backup.
- **Projects made in Lazy Mixtape Maker**: the helper shows the info the project already has, and **Save to project**
  writes your changes into it. A change to song info or vocals only is saved without re-planning the mix.

## What plays in the video

The **✎** box's **In the video** part picks what Lazy Mixtape Maker shows behind the song when it makes a video of the
mix: let Lazy Mixtape Maker choose (the default), a visual from its library (built-in or one you added), a music
video's own picture, a video clip of your own, or a YouTube video (paste its link), which loops silently for the
whole song. A preview shows how it'll look, with the song's title card on top. The preview and the song always go
together: picking a visual starts the song with it, **■ Stop the song** stops both, and until the song plays the
visual shows a still frame. When the song can't play in the preview, the visual stays still.

**🔎 Find its music video** (both apps; also in the visual list as "Find its music video on YouTube…") searches
YouTube for the song's artist and title followed by "music video", using what's in the box's Artist and Title fields
right now. The results show each video's picture, title, channel, length and views; pick one and it fills in the
YouTube link exactly as if you'd pasted it, so it's saved, previewed and downloaded the same way. Change the words
in the search box and press Search (or Enter) to look again. Live streams are left out.

In the song list, a line under each song's title and artist says what its video uses: **Own video**, **YouTube
clip**, **External video** (a clip of your own, or a video other than the song's own), or the visual's name. Songs
left on "Let Lazy Mixtape Maker choose" have no line.

- **Shadertoy** and **MilkDrop** visuals run live with the song.
  MilkDrop is drawn by Butterchurn, a web copy of MilkDrop, so it looks close to Lazy Mixtape Maker's but not
  identical. One built-in preset ("Martin - pixies party (Hakan mash-up)") can't be converted and shows a note.
- **Jaguar CD** visuals show a 2-second loop (while the song plays) recorded from Lazy Mixtape Maker's own Jaguar engine playing a test beat
  (`renderer/jaguar/`, made with `scripts/make-vlm-gifs.py`). In the mix they follow the song.
- **YouTube videos** play muted in the preview, alongside the song. The computer downloads the video (MP4, up to 1080p) into the mix's
  `clips` folder when it builds the mixtape, saves the project or puts song info into a saved mix. Packs carry the
  link until it's downloaded. If a download fails, the build carries on and Lazy Mixtape Maker picks that song's
  visual; the link stays in the session so the next build tries again.

- **Computer**: your own visuals are read from Lazy Mixtape Maker's folder (`%APPDATA%\LazyMixtapeMaker`,
  `~/Library/Application Support/LazyMixtapeMaker`, `~/.local/share/LazyMixtapeMaker`, or `LMM_DATA_DIR`).
- **Phone**: export your visuals in Lazy Mixtape Maker and open the `.lmmshaders` file with **Open session**, or open
  a pack from the computer, which brings them along.
- Packs and sessions carry the choices, the clips (in `clips/`) and your own visuals. **Save to project** and **Put
  song info into a saved mix…** write them into a `.lmm` the way Lazy Mixtape Maker keeps them, with clips copied into
  the mix's `clips` folder. A plain `.m3u8` can't carry visuals.
- Songs you leave on "Let Lazy Mixtape Maker choose" are still picked by Lazy Mixtape Maker, and may come out different
  once some songs in the mix have their own choice.

## Importing visuals (Shaders tab)

Both apps have a **Shaders** tab that imports visuals the same way Lazy Mixtape Maker's own import does:

- a Shadertoy ZIP (the browser extension's "Export ZIP", with its pictures), Shadertoy JSON (one shader or a whole
  profile export) or Shadertoy code (.glsl, .frag, .fs, .txt);
- MilkDrop presets (.milk), or a ZIP with a preset and its textures;
- or paste the code, JSON or preset into the box and press **Add**;
- or switch to **Multi-pass** and paste each Shadertoy tab (Common, Buffer A-D, Image), choosing what each
  iChannel reads, the same way Lazy Mixtape Maker's Multi-pass tab works.

Every pass is compiled the way Lazy Mixtape Maker wraps it (its song uniforms included). Code that doesn't compile
is turned away with the pass, line and reason, and a visual Lazy Mixtape Maker already has isn't added twice.

- **Computer:** imported visuals go straight into Lazy Mixtape Maker's visuals library (its data folder's `shaders`
  folder, the same place its own import uses). Restart Lazy Mixtape Maker if it's open.
- **Phone:** imported visuals can be picked for songs at once and ride along in the next **Save pack**. Opening that
  pack in the desktop app adds them to Lazy Mixtape Maker's library, where every mix can use them.

Tap a Shadertoy visual's name on the list to play it there, to a stand-in beat, until you tap it again or pick
another. It rests while you're on another tab or away from the app. MilkDrop presets play in a song's ✎ box.

### Pictures of the visuals

The visual picker in a song's ✎ box shows a small picture beside each visual. Lazy Mixtape Maker's own Shadertoy
visuals and the Jaguar CD effects come with theirs (`renderer/thumbs`, made by `scripts/make-visual-thumbs.js`).
The MilkDrop presets, your own visuals and anything you import get theirs drawn on the device the first time
they're needed, and kept (the computer keeps them in the app's settings folder under `visual-thumbs`).

## Phone to computer

The phone app does everything the desktop app does except download and save into a mix: search, YouTube and
Spotify links, previews, songs and music videos from the phone, duplicates, opening `.lmm` projects. How songs are
saved (MP3/FLAC, videos) is set on the computer, which does the downloading. The phone can't add a whole folder
(Android's file picker only hands over files), so pick the files instead.

1. On the phone, search YouTube Music, paste links, or add songs from the phone, and put them in order.
2. Press **Save pack**. It packs the playlist, its song info and cover pictures, and the song files you added
   from the phone into one `.lmmpack`
   file (an ordinary zip), saves it on the phone in **Documents/LMM Playlist Helper**, then opens Android's share
   menu so you can send it to your computer (Quick Share, Drive, email, USB, whatever's easiest).
3. On the computer, **Open session** and pick the file. The songs are unpacked straight into the mixtape's own folder
   (the one **Build** makes in your mixtapes folder, or the project's `songs` folder when the pack is a Lazy Mixtape
   Maker project), so that folder is where the songs live from then on. **Build** (or saving into the project)
   moves them into place there, not copies, and deletes any that you took off the list. If no mixtapes folder is set
   yet, they're unpacked into a "<name> songs" folder beside the pack, and that folder is emptied and removed once
   the songs have moved into the mixtape. The pack itself is never touched: keep it or delete it.

**Open session** on the phone opens a saved `.lmmpack` again, with its songs, so you can keep changing the playlist
and send it again. It also opens an older `.lmmhelper` file.

While you work, the phone app keeps its own copy of every song you add from the phone and every song in a pack from
the computer, in its private storage. So the songs still play, and still go into the next pack, after you switch to
another app and come back, even if Android closed the app in the meantime, or after you restart the phone.

Those copies are only there until you **Save pack**. Once the pack is saved, the app deletes its copies and plays the
songs straight out of the saved pack in Documents/LMM Playlist Helper, so each song is on the phone once (as your
original file, plus inside the pack). Opening a pack this phone saved makes no copies at all. Leave the pack where the
app saved it: if you move or delete it, the songs that only it holds can't play until you open it again. When the app
starts it also clears copies no song uses, a pack it shared from its cache last time and any save that was cut short.
Your own song files are never touched. If a copy couldn't be made, for example because the phone is full, the log
says so and that song plays only until the app is closed. A song whose copy is gone can be added again; otherwise the computer looks for it in your
**Music folders** (Settings) by artist, title and length: press **Find phone songs**. Anything not found can be picked
by hand (click "not found") or removed.

The phone app keeps out from under the phone's status bar at the top and its navigation bar at the bottom (both the
three buttons and the gesture bar), so nothing you need to tap or read sits behind them.

On the phone, move a song by dragging the **⠿** handle on its left, or touch and hold the song and drag. Drag near the
top or bottom of the screen to scroll the list (it speeds up the longer you hold there); ▲ ▼ move a song one place.

### Computer to phone

**Save pack** on the desktop does the same the other way: it puts the playlist, song info, cover pictures and a file
for every song into a `.lmmpack`, so everything plays on the phone. Copy it to the phone and open it there with
**Open session**; the songs come in as phone songs, so they play and go back in the next pack.

- **Your own songs** go in as they are.
- **YouTube songs** go in as files too: the copy an earlier **Build** of the mixtape made, or downloaded right then
  (with the same MP3/FLAC/video settings as a build) into `YouTube downloads (playlist helper)` in the folder your
  mixtape folders go in. Once the pack is saved, those downloads are deleted, because the pack has them: saving
  another pack, and **Build**, take them back out of the saved pack instead of downloading them again (as long as the
  pack is still where you saved it; otherwise they're downloaded again). The **Stop** button stops the downloading. A song YouTube won't give
  (taken down, blocked, no internet) stays a link, and the log names it; save the pack again to retry.
- **Songs already in a Lazy Mixtape Maker project** you're editing go in as a copy of the file the project uses, so the
  phone can play them. They stay the project's songs, so the mix keeps its settings for them.

When that pack comes back to the same computer, songs that are still where they were are used there instead of being
copied again; the rest are unpacked into the mixtape's own folder, as above.

What can't travel: a YouTube song YouTube won't give the computer stays a link (the phone plays it from YouTube when
it's online), and a phone song that was never packed and isn't on the computer stays listed without a file.

## Progress and problems

On the phone, anything that takes a while (adding songs, opening a pack, saving a pack, reading a YouTube or Spotify
link) opens a progress window. It shows how far along the whole job is, which step it's on ("Step 2 of 5: Packing
the songs") and what it's doing right now, like which song is being copied. While the phone copies songs into the
app you can press **Keep working** and the copying carries on in the background.

When something goes wrong, both apps say which song or file it was and where it comes from: a local file on the
phone, a local file on the computer, a YouTube link (with the link), or a Spotify song matched to a YouTube link. They
say what went wrong in plain words and what to do about it. Before saving a pack the phone checks that it can still
read every song file. If the phone won't let it read one (the file was moved, renamed, edited or deleted after you
added it, or it lives in a cloud app like Drive that took access back), the pack is saved without that song and the
app names it, so you can add it again.

### Working in the background (phone)

A job on the phone keeps going when you switch to another app or the screen turns off. While it runs there's a
notification with its progress. When it's done, a notification says how it went, or which song or file had a problem.
You only get that if you left the app or the job took more than a few seconds. Tap it to go back to the app. The first
time a job starts, Android 13 and later ask whether the app may show notifications. If you say no, jobs still keep
going; you just won't see the notifications (you can turn them on later in Android's settings for the app). If a pack
is saved while you're away, the share menu opens when you come back, since Android only opens it over the app itself.

Saving a pack, and copying the songs out of a pack you open, are done by the app's own Android code rather than its
web page (since 0.7.5). Android slows a web page right down, or pauses it, while the screen is off or another app is in
front, and the page had to pass every song through as text, so a big pack could sit at the same spot all night. Now
the files are read and written directly, on their own, and the notification shows the megabytes as they go. The few
steps after that (clearing the app's song copies, the share menu) happen when you come back to the app.

A save that's cut short can't cost you a pack or songs: the new pack is written beside the old one as
"<name>.lmmpack.saving" and only takes the old one's place in one step once it's whole. If the app is closed at just
that moment, it sorts it out the next time it starts. Songs you add to the app are still copied into it the old way.

## Duplicates

**Check for duplicates** (above the tracklist) lists songs that are in the list more than once and why: the same file,
the same YouTube video, the same phone file, the same song twice in a mix, or the same artist and title. For each
song you pick which copy to keep (each one shows where it comes from: YouTube, a file, the phone, or already in the
mix), or **Keep them all**. Sure matches start on the first copy; same-title songs with very different lengths start
on **Keep them all**, since they may be a remix or another take.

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
| Android | `…-android.apk`: allow installs from your browser or file manager, then open it. From 0.7.1 on, a new version installs over the old one (coming from 0.7.0 or older, uninstall the old app once first) |

## Opening files with a double-click (computer)

The computer app has its own icons for the files it uses, and opens them when you double-click them:

| File | Icon | Opens as |
| --- | --- | --- |
| `.lmmhelper` | SESSION (cyan) | a session, like **Open session** |
| `.lmmpack` | PACK (pink) | a song pack, like **Open session** |
| `.lmm` | LMM (purple) | a Lazy Mixtape Maker project to change |
| `.milk` | MILK (green) | a MilkDrop preset, imported on the Shaders tab |
| `.glsl`, `.frag` | GLSL, FRAG (orange) | Shadertoy code, imported on the Shaders tab |

The helper's own two (`.lmmhelper`, `.lmmpack`) are set up the first time it starts. The other four belong to other
apps, so they're only added when you tick them in **Settings → Files that open in the helper when double-clicked**,
and even then the helper only joins **Open with**: whichever app opens them now keeps doing so. `.m3u8` isn't on the
list: the helper writes those for Lazy Mixtape Maker but can't open them. `.zip`, `.json`, `.txt` and `.fs` are too
general to take.

If the helper is already open, the file opens in it (no second window). If the list on screen has changes that
aren't saved to a file, it asks first: **Save this mixtape first**, **Open without saving** (the auto save still has
it until the next change) or **Cancel**. Visual files never replace the list.

What each system needs, since the downloads have no installer:

- **Windows (zip):** unzip it where you want to keep it and start it once. It registers for you only (no admin
  rights). The first double-click on a `.lmmpack` may ask which app to use: pick the helper and tick **Always**. If
  you move the folder, start it once from the new place.
- **Linux / Steam Deck (AppImage or tar.gz):** start it once in Desktop Mode. It adds a launcher, the file types and
  icons under `~/.local/share` (for you only). If you move the AppImage, start it once from the new place.
- **Mac (zip):** move the app to **Applications** and open it once (right-click → Open the first time, since it isn't
  signed). macOS reads the file types from the app itself.

## Building it yourself

### On Windows, the easy way

1. Install **Node.js** 24 or newer, the "LTS" version from https://nodejs.org (the desktop app also builds with 22).
2. For the Android app, also install **Android Studio** from https://developer.android.com/studio. Open it once and
   let its setup download the Android SDK (the "Standard" setup is fine). It brings the Java the build needs.
3. Get this repository onto the PC: **Code → Download ZIP** on GitHub and unzip it, or `git clone` it.
4. Double-click **build-windows.bat** in the main folder.

It checks for each tool first and says what's missing, then builds the Windows app and the Android APK and opens the
`dist` folder with them in it. The first run downloads a lot (Electron, Gradle and the Android build tools) and can
take a while; later runs are much quicker. To build one only, run `build-windows.bat desktop` or
`build-windows.bat android` from a command prompt in that folder. The APK is a test ("debug") build, the same kind
the GitHub builds make; Android asks to allow installing from your file manager the first time.

### Any system, step by step

`node scripts/build-local.js` does the same on Windows, Mac or Linux (add `desktop` or `android` to build one). Or by
hand:

```
npm ci
npm run fetch-bin      # downloads yt-dlp and Deno into bin/ for this computer
npm start              # run from source
npm test
npm run dist           # package for this computer into dist/   (npm run dist:win on Windows)
```

Android (needs Node 24, JDK 21 and the Android SDK):

```
cd android-app
npm ci
npm run sync
cd android && ./gradlew assembleDebug      (gradlew.bat assembleDebug on Windows)
```

## How it's put together

- `renderer/`: the screens, plain HTML/CSS/JS, shared by both apps.
- `shared/`: the session format, reading and rewriting Lazy Mixtape Maker projects (`lmmproject.js`), song packs
  (`songpack.js`), the duplicate finder (`duplicates.js`), file naming and matching rules, YouTube Music search and
  playlist reading (`ytmusic.js`) and Spotify lists matched to YouTube Music (`spotify.js`).
- `main/`: the desktop app (Electron): yt-dlp, ffmpeg, copying files, building the folder, starting Lazy Mixtape Maker,
  saving changes into a project through Lazy Mixtape Maker's command line (`projectedit.js`), unpacking song packs
  (`songpack.js`), previews (`preview.js`) and YouTube videos used as visuals (`ytclips.js`).
- `renderer/milkdrop.html` + `shared/milkview.js`: the live MilkDrop preview, in a sandboxed frame. The vendored
  Butterchurn files in `renderer/vendor/` come from `node scripts/make-milkdrop-vendor.js` (set `LMM_SRC` to also
  convert Lazy Mixtape Maker's featured presets).
- `test/lmm-real/`: tests that run the helper against Lazy Mixtape Maker's real session and plan code
  (set `LMM_SRC` to its source folder).
- `renderer/platform-android.js` + `android-app/`: the Android app (Capacitor).

Coded by Claude & Emmanuel Hoachlander. GPL-3.0, like Lazy Mixtape Maker.
