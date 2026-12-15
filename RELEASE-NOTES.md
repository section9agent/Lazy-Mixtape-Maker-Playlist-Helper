## Lazy Mixtape Maker Playlist Helper 0.3.0

**Send the phone's songs to the computer**
- **Send to desktop** on Android now offers to pack the song files you added from the phone together with the
  playlist, in one `.lmmpack` file (an ordinary zip). It shows the total size first; Cancel sends just the playlist.
- On the computer, **Open session** opens the pack: the songs are unpacked into a "<name> songs" folder beside it and
  used straight away, so there's nothing to find. Opening the same pack again reuses the files.
- Works for new mixtapes and for planned changes to a Lazy Mixtape Maker project. Songs added to a project from a
  pack are copied into the project's own `songs` folder when you save.
- A pack that didn't finish copying is caught (every file is checked) and nothing half-written is left behind.
- Phone songs picked before the app was last closed can't go in the pack; the computer still looks for those in your
  music folders, like before.

**Check for duplicates** (desktop and Android)
- Lists songs that are in the tracklist more than once and says why: the same file, the same YouTube video, the same
  phone file, the same song twice in a mix, or the same artist and title (ignoring "(Official Video)", "[HD]",
  "feat." and the like; "Remix", "Live", "Extended Mix" count as different songs).
- The first copy stays. Sure matches are ticked for removal; same-title songs whose lengths differ a lot are shown
  but left unticked, since they may be another version.
- In an opened `.lmm` project, removed copies leave the mix when you **Save to project**, with the usual warning.

## Lazy Mixtape Maker Playlist Helper 0.2.0

**Change the songs of a mix made in Lazy Mixtape Maker**
- **Edit LMM project** opens a `.lmm` project. Add songs from YouTube Music or your files, take songs out or drag
  them into a new order, then **Save to project**.
- A warning before saving explains what changes: Lazy Mixtape Maker re-plans its own choices (tempos, blends,
  AI effects), mostly around the songs you changed. Your hand edits on the other songs stay.
- The changes are made by Lazy Mixtape Maker's own command line, so it needs to be installed and set in Settings.
- A copy of the project is saved beside it first, and the project is put back if anything goes wrong.
- On Android, open a `.lmm`, plan the changes and **Send to desktop**; the desktop app saves them into the project.

Sessions that carry project changes can only be opened by 0.2.0 or later.

## Lazy Mixtape Maker Playlist Helper 0.1.0

The first version of the companion app for Lazy Mixtape Maker.

**Desktop (Windows, macOS, Linux / Steam Deck)**
- Search YouTube Music, or paste a song, album or playlist link.
- Add your own songs or whole folders, or drag them in.
- Drag songs into order, then **Build mixtape folder**: numbered MP3s (320 kbps) from YouTube with cover art,
  your own files copied as they are, plus a portable `.m3u8` playlist.
- **Open in Lazy Mixtape Maker** starts it with the playlist, songs in your order.
- Build again after changes: nothing is downloaded twice.
- **Update YouTube downloader** in Settings for when YouTube changes break things.

**Android**
- Search YouTube Music and add songs from the phone.
- **Send to desktop** shares the session file; the desktop app downloads and finds the songs.

Unzip and run. The macOS build isn't signed; see the README if macOS calls it damaged.
