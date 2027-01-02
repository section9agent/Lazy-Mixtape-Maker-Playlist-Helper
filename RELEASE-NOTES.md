## Lazy Mixtape Maker Playlist Helper 0.9.2

**Make videos and clips smaller**

- In a song's ✎ box, **Make this video smaller** re-encodes a song's own video, and **Make the clip smaller** (under
  the preview, when the song uses a clip of yours) does the same for the clip. It makes a smaller copy and leaves
  your original file exactly as it was. Press **Save** in the box to use the copy, or Cancel to keep the original;
  Undo puts the original back too.
- The copy is H.265 (HEVC), which packs the same picture into roughly half the space of the H.264 most phones and
  cameras record in. Lazy Mixtape Maker plays it (it reads video with ffmpeg). In Settings, **"Make smaller" re-encodes videos
  as** can be set to H.264 if you want the copies to preview on Linux or the Steam Deck, where the preview can't show
  H.265.
- Settings also sets the picture size (**…at most**): 1080p (the default), 720p, or the size it is. A 4K phone video
  brought down to 1080p shrinks the most.
- A song's video keeps its sound, copied across as it is, so it stays in step with the picture. A clip's copy has
  no sound, because the mix plays clips silently.
- There's a progress window with Stop. Stopping, or the copy coming out no smaller, leaves the original in use and
  deletes the half-made copy. A video that's already packed tightly (say, one made smaller before) is left alone
  rather than blurred further. It says before starting if there isn't the space for the copy.
- **Computer:** the copies go in "Smaller videos (playlist helper)" in your mixtapes folder, and Build and Save pack
  use them like any other file.
- **Phone:** the copy is made by the phone's own video encoder (the same one the camera uses), so it's quick and
  doesn't drain the battery the way a software encoder would. It keeps going with a notification if you switch
  apps. If Android closes the app while it works, the copy is kept when it finished, and the ✎ box picks it up at
  once next time; otherwise nothing changed and it tells you.

## Lazy Mixtape Maker Playlist Helper 0.9.1

**Packs over 4 GB, in parts**

- There's no size limit on a pack any more. A pack over 4 GB is saved in parts, each an ordinary zip file under 4 GB
  (so a FAT32 memory card or USB stick takes it too): "Mix.lmmpack", "Mix.part2.lmmpack", "Mix.part3.lmmpack" and
  so on, side by side. A song or video bigger than what's left in a part, even one over 4 GB by itself, is split
  into pieces across the parts and put back together when the pack is opened. A pack under 4 GB is one file,
  exactly as before, so older versions still open it.
- **Computer:** Save pack writes every part, then puts them all in place together. Open any one of the parts (or
  double-click it): the others are found in the same folder, by name, or by what they say they are if they were
  renamed. It says before saving if the folder hasn't got the space.
- **Phone:** Save pack saves every part in Documents/LMM Playlist Helper and shares them all at once. If the app is
  closed part way, either the old parts or all of the new ones are there, never a mix of the two. Songs play
  straight from whichever part they're in, and a video in pieces is joined into one file to play. It says before
  saving if the phone hasn't got the space.
- **Opening a pack in parts on the phone:** press Open session and pick all the parts together (touch and hold one,
  then tap the others). For a pack this phone saved itself, picking part 1 is enough. If a part is missing, or one
  picked is from another save of the pack, the message names it.
- The computer app reads song files over 4 GB correctly when saving a pack (Node's own file reader got their size
  wrong).

## Lazy Mixtape Maker Playlist Helper 0.9.0

**The phone app closing while saving (Android offering to uninstall Android System WebView updates)**

- The phone app's own part that talks to Android wrote every step it took, with everything it carried, into the
  page's log, and the log kept it. So every **Save progress** left its whole saved text (17 MB for a 304-song mix
  with covers) in the app's memory for as long as the app was open: 24 MB became 127 MB after six saves in a test.
  When the page ran out, it closed, which took the app with it and made Android blame the WebView. That log is now
  off. It also grew a little with every pack saved and every cover written.
- **Save progress** is written a piece at a time (half a megabyte each, a cover never split) instead of as one huge
  text, under another name first. The last saved progress stays whole until the new one is complete, so a save cut
  short (the app closed, the phone out of space) can't damage it; the leftover piece is cleared on the next start.
  Nothing else about the file changes, except it's written without spacing (opens the same on both apps).
- The phone's visuals list and the auto save are read in pieces too, and the visuals list is written that way.
- If the phone's web view does close anyway, the app now starts its screen again by itself instead of closing, and
  carries on from the auto save and where you were (the open song info box with its unsaved changes). If it closes
  more than three times in a minute, the app closes rather than keep trying.

## Lazy Mixtape Maker Playlist Helper 0.8.9

- A long message in the song info box's video area (a long file name, or the player's reason a video can't
  play) wraps inside the box on a phone instead of running off its sides.

## Lazy Mixtape Maker Playlist Helper 0.8.8

**Videos in the phone's song info box**

- Songs and clips that play from a pack saved on the phone (in Documents/LMM Playlist Helper) used to be read whole
  through the app's page into memory before they could show: slow for a big music video or clip, and a big one could
  fail with "This video can't be played in the preview". The app's own code now copies the file out of the pack in
  one go into a playing file the player streams and seeks in, keeping the last 3 and deleting them on the next start.
  Playing the song no longer takes the box's video file away either.
- While a video gets ready the box says "Loading the video NAME (SIZE)…" instead of showing a black box.
- When a video really can't play, the message says why: the file couldn't be read, the phone couldn't decode it
  (a codec like HEVC or AV1), or the phone's player doesn't play that kind of file (MKV, AVI and the like; an H.264
  MP4 copy would play), with the file's name and size. A read that broke off is tried once more first.
- The same reasons show in the preview player under the song list.

## Lazy Mixtape Maker Playlist Helper 0.8.7

**Undo**

- **Undo** and **Redo** buttons above the song list, on both apps (and Ctrl+Z, Ctrl+Y or Ctrl+Shift+Z on the
  computer). They cover every change to the list: removing songs (one, Clear, or removing duplicates), adding
  songs, moving them (dragging, ▲▼), saving a song's info box (title, artist, cover, Remove vocals, visual), picking
  a phone song's file on the computer, Find phone songs, and renaming the mix. Up to 50 steps back.
- Removing a song, clearing the list or removing duplicates shows a pop-up with its own **Undo** for a few seconds.
- A song that comes back is in its old place with its cover, info and visual, and still plays: the phone keeps its
  copy of the song file while Undo can still bring it back.
- On the phone the history survives Android closing the app in the background.
- Not undone: opening or starting another mix (they start a fresh history), visuals imported on the Shaders tab
  (they go into Lazy Mixtape Maker), and on the phone **Save pack** starts the history afresh, because the pack
  keeps only the songs on the list and the app then deletes the others to free the space. Undo isn't for text
  you're typing in a box (the box's own undo is).

**File name in song info**

- The song info box shows the song's own file name on both apps, as it was named where it came from (also for
  songs from a pack or a project, never the name of the phone's private copy). Long names wrap onto more lines.

## Lazy Mixtape Maker Playlist Helper 0.8.6

**Song previews**

- A song playing in the song info box stops when you press Cancel or Save. Picking visuals while the song was still
  loading used to start one extra copy of the song per pick, and those carried on after the box closed. Now only one
  copy plays, and closing the box stops it even while it's loading (both apps).
- Previews have play/pause, a seek bar and the time in a bar of their own, always showing and always under the
  video, never over it: the preview under the song list (a video's own controls used to cover it and hide after a
  few seconds) and the song info box while its song plays. Pausing there holds the visual too.

**The phone's file pickers survive Android closing the app**

- If Android closed the app while a file picker was open, what you picked was lost and the app started over. The
  phone now uses Android's own picker everywhere, which hands the files to the app when it starts again, and the app
  finishes the job: importing visuals (ZIP, JSON, .milk and the rest), adding songs, opening a session, pack or
  project, a cover picture, a video clip, and a picture or clip for a multi-pass shader channel. The song info box or
  Shaders tab comes back first, as in 0.8.5, and then the file is used.
- 0.8.5's first auto save after updating wrote every cover as a file of its own, and if that happened as you switched
  to the file picker it was a lot of work at the moment Android picks apps to close. That's now done while the app is
  in use, and a save made just as you switch away keeps everything in one file instead.

## Lazy Mixtape Maker Playlist Helper 0.8.5

**The phone app comes back where you left it**

- Android closes apps in the background when it wants the memory, and switching to Chrome to look up a song is
  enough. The phone app then started from the top: the mix was kept, but an open song info box and everything you'd
  done in it was gone. Now the app notes where you are whenever you switch away, and puts it back when it starts
  again: the song info box with your unsaved title, artist, cover choice, Remove vocals, visual, YouTube link, music
  video search and the visual list's search, plus the tab you were on, what you'd typed in the search and paste boxes,
  search results, the duplicates you were going through, and where you'd scrolled to. Your changes come back
  unsaved: Save keeps them, Cancel drops them. A line in the box says it was put back.
- Not put back: a song preview that was playing, a job's progress window, and a picture or clip picked for a
  multi-pass shader channel (pick those again).
- The phone app uses less memory, so Android should close it less often: the song list shows small copies of the
  covers, and the auto save keeps each cover as its own file, written once, instead of writing the whole list with
  every cover (about 18 MB for 304 songs) each time something changed and each time you switched away.

## Lazy Mixtape Maker Playlist Helper 0.8.4

**A progress window on the computer too**

- The computer app now shows the same kind of progress window as the phone while it works: the overall
  percentage, the step it's on, and the song it's working on. It opens for **Build mixtape folder**, **Save pack**,
  **Save to project**, opening a session, song pack or project (including by double-click), adding songs from a
  YouTube or Spotify link, **Find phone songs** and **Put song info into a saved mix…**. It only appears when the
  work takes more than a moment, never over a file dialog.
- **Stop** in the window stops a build, a pack being saved or a project being saved, like the Stop button beside
  Build.
- The log under the song list still says everything as before.

## Lazy Mixtape Maker Playlist Helper 0.8.3

**The visual list in a song's ✎ box opens straight away, and the app keeps answering while its pictures come in**

- **Fixed:** opening the visual list could freeze the computer app (and slow the phone app), most of all with a
  big visual library. It used to draw a picture of every visual that didn't have one yet, all at once, starting
  MilkDrop's graphics afresh for each one, which on built-in graphics held up the whole window. Now only the
  visuals you can see in the list get pictures, one at a time with pauses (longer while you scroll or click), and
  the rest wait until you scroll to them. Closing the list stops the drawing.
- **Your own MilkDrop presets use the pictures Lazy Mixtape Maker already drew** of them (computer), so most of
  them need no drawing at all.
- A visual that can't be drawn is remembered, so it isn't tried again every time. If MilkDrop pictures turn out
  too slow for the graphics chip, the rest show their name instead until the app is started again.
- Release notes now list only what's new since the last published version.

## Lazy Mixtape Maker Playlist Helper 0.8.2

**Each song in a Lazy Mixtape Maker project gets its own file again (computer)**

- **Fixed:** opening a `.lmm` on the computer could show each song with the cover of the song next to it in the
  song info box, and play that song's sound in the preview. The helper looked for a song's file by the name the
  project saved and took whatever file had that name. When the files in the project's folder had been renamed or
  renumbered since the project was saved, that name could belong to a different song by then. Now it checks
  that the file is the same song, the way Lazy Mixtape Maker does (by the song's fingerprint), and otherwise finds
  the song under whatever name it has now. A file with the right name but a different song in it is passed over,
  and the "not found" message says so.
- This also fixes which file goes into a song pack saved on the computer from such a project.
- Nothing the helper saved into a project was affected: it never writes a song file's own cover into the
  `.lmm`, and it never changes a project's song files.

## Lazy Mixtape Maker Playlist Helper 0.8.1

**The new Lazy Mixtape Maker logo**

- The computer and Android apps now show the new chrome-and-stripes logo, at the top and in the About box. Everything
  else looks and works just as it did.

## Lazy Mixtape Maker Playlist Helper 0.8.0

**Find a song's music video on YouTube, and the computer app's files get their own icons and open with a double-click**

- **🔎 Find its music video** (both apps, in a song's ✎ box): searches YouTube for the artist and title followed by
  "music video", and lists the videos with their picture, title, channel, length and views. Pick one and it fills in
  the YouTube link exactly as if you'd pasted it, so the song's video is that YouTube video, saved, previewed and
  downloaded the same way as before. You can change the words and search again. It's also in the visual list as
  "Find its music video on YouTube…". The computer falls back to YouTube Music, then to the YouTube downloader, if
  YouTube's search doesn't answer.
- **File icons (computer):** `.lmmhelper` (SESSION), `.lmmpack` (PACK), `.lmm` (LMM), `.milk` (MILK), `.glsl` and
  `.frag` (GLSL, FRAG), in the same neon look as the app.
- **Double-click to open (computer):** the helper's own `.lmmhelper` and `.lmmpack` open in it from the first start.
  `.lmm`, `.milk`, `.glsl` and `.frag` belong to other apps, so they're added only if you tick them in Settings, and
  then only to "Open with", never in place of the app that opens them now. A file double-clicked while the helper is
  open opens in the same window; if the list there isn't saved to a file, it asks whether to save it first, open
  without saving, or cancel. Visual files go straight to the Shaders tab.
- Windows: start the helper once after unzipping (and again if you move it). Linux and Steam Deck: start it once in
  Desktop Mode. Mac: move it to Applications and open it once.

## Lazy Mixtape Maker Playlist Helper 0.7.8

**Phone songs keep their place for good, and a song that can't play says why**

- **Where each song's file is, is now kept in a file in the app's own storage** (phone), written as soon as it
  changes and again when you switch away. It used to be kept only in the browser's own storage, which writes its
  changes out later, so when Android closed the app in the background the latest notes could be lost and the songs
  went back to "no file". The browser's storage still keeps a second copy, and the auto saved list is no longer
  written there on the phone (the auto save file has it), so it's never busy with a big list.
- **Lost songs are found again in more places**: the packs in Documents/LMM Playlist Helper, as before, and now every
  pack you open with Open session, wherever it's kept (the app keeps Android's permission to read it). Songs from a
  pack kept elsewhere are copied into the app again. This happens when the app starts, when you play a song, and
  before Save pack.
- **A song that still can't play says why**: how many songs the app has a note of and when it last saved that list,
  which packs it looked in, and for each one whether the song wasn't in it, it couldn't be read (with what Android
  said), or it was found. A MIX song that the computer didn't put in the pack says that instead.
- A pack opened with 0.7.7 or older isn't remembered yet, so if a song is already lost from one of those, open that
  pack once more and the app remembers it from then on.

## Lazy Mixtape Maker Playlist Helper 0.7.7

**Songs keep playing on the phone after you switch apps** (plus the Shaders tab previews from 0.7.6)

- **Fixed (phone):** after switching away from the app and back, songs in an opened pack could say "This song is in
  the mix on the computer" (or that the phone doesn't have the song) until the pack was opened again. When Android
  reloaded the app, its start-up clean-up looked for the song list only in the browser's storage. Since 0.7.4 a long
  list with covers is kept only in the auto save file, so it found no list there and forgot where every song was
  (and deleted the copies it kept of songs you added). It now goes by the list the app has open, or the auto save
  file, and forgets nothing when it can't find a list at all.
- **A mix that's already stuck fixes itself:** songs and video clips the app lost track of are looked up again in the
  packs saved in Documents/LMM Playlist Helper, when the app starts and when you play one, with no reopening. Save
  pack does the same first, so a pack saved in that state still has every song. Songs copied from a pack kept
  somewhere else (one from the computer, say) need that pack opened once more if 0.7.6 already deleted their copies.

## Lazy Mixtape Maker Playlist Helper 0.7.6

**Shaders tab previews keep playing** (plus the faster phone pack saving from 0.7.5)

- **Tapping a visual's name on the Shaders tab (both apps) plays it until you tap it again or pick another.** Before,
  it played for 2 seconds and then froze on that frame. It moves to the same stand-in beat the pictures are made
  with; with a real song, it's the song's ✎ box as before.
- It rests while you're on another tab or the app is put away, and picks up again when you come back (on the phone,
  it's drawn again if Android took the graphics away meanwhile).
- MilkDrop presets still play in a song's ✎ box only.

## Lazy Mixtape Maker Playlist Helper 0.7.5

**Saving a pack on the phone keeps going with the screen off, and is much faster**

- **Save pack (phone)**: the pack is now written by the app's own Android code, not its web page. The web page had to
  pass every song through as text, and Android slows it right down, or pauses it, when the screen is off or you
  switch apps, so a big pack could sit at the same spot all night. Now the songs are read and written directly, and
  the notification counts the megabytes up even while the screen is off. The pack is byte for byte the same file as
  before, so the computer opens it as it always has.
- **Opening a pack (phone)**: Open session now uses Android's own file picker. A pack the app saved itself opens
  without copying anything; songs in any other pack (from the computer, say) are copied into the app by its own
  code, in one go.
- **A stopped save can't lose anything**: the new pack is written beside the old one and only takes its place, in one
  step, once it's whole. A save cut short leaves the old pack and every song as they were, and the half-written file
  is cleared on the next start. If the app is closed right at the moment the new pack takes the old one's place, the
  next start sees that and plays the songs from the new pack.
- Songs you add from the phone are still copied into the app the old way.

## Lazy Mixtape Maker Playlist Helper 0.7.4

**Save progress on the phone, and auto save on both apps** (plus the visual pictures from 0.7.3)

- **Save progress (phone)**: saves where you are as a file in Documents/LMM Playlist Helper, named
  "<mixtape> (progress).lmmhelper", without packing any songs. The songs stay in the app so they keep playing, and
  Open session opens the file again. It carries the visuals you imported on the phone too. Save pack is still the
  one that bundles the songs for the computer. The phone's buttons are now in two rows: New, Open session and the
  icons on top, Save progress and Save pack under them.
- **Auto save (both apps)**: every change is saved on its own a moment later, and straight away when you switch
  away from the app. Opening the app again carries on from there, and the log says so. The line under the mixtape
  name shows when it last saved (or says plainly if it couldn't).
- **Why it was needed**: the apps already kept a copy of the list, but in the browser's small storage. A long list
  with cover pictures (like a 304-song mix) could be too big for it, and then nothing was kept. Auto save now
  writes a file in the app's own storage instead, which has room for it (tested with 304 songs and 300 covers).

## Lazy Mixtape Maker Playlist Helper 0.7.3

**A picture of every visual in the song's visual picker**

- **The "In the video" choice in a song's ✎ box is now a list with a small picture beside every visual** (both
  apps), grouped as before, with a box to find a visual by name. The choice you've made shows its picture too.
- **Lazy Mixtape Maker's own Shadertoy visuals and the 90 Jaguar CD effects** have their pictures built in.
- **Everything else gets its picture drawn on your phone or computer the first time the list needs it**: the
  60 featured MilkDrop presets, your own visuals from Lazy Mixtape Maker, and every visual you import or paste on the
  Shaders tab (those are drawn straight away). A picture is the frame 4 seconds in, the way Lazy Mixtape Maker makes
  its own, and it's kept, so each is drawn once. Changing a visual's code gets it a new picture.
- While pictures are being drawn, their spots shimmer; the list can be used meanwhile.

## Lazy Mixtape Maker Playlist Helper 0.7.2

**Visual previews draw again**

- **Fixed: every Shadertoy visual preview stayed black in 0.7.1**, on the phone and on the computer (the ✎ box and
  the Shaders tab). A setting the preview needs every frame was deleted by mistake while the compiling was reworked,
  so it stopped before drawing anything. A new test now runs the preview's drawing code, so this can't slip through
  again.
- **When the phone takes the graphics away** (Android can do this while you're in another app), the preview is made
  again when you come back instead of staying black.
- **A preview that only draws black now says so on screen**, with what the graphics reported (frames drawn, size,
  the phone's graphics chip), instead of a silent black box. Some visuals really do start black; for the rest, a
  screenshot of that line shows what went wrong.

## Lazy Mixtape Maker Playlist Helper 0.7.1

**Fixes for the Shaders tab, and phone updates that install over the old app**

- **The Android app now updates in place.** Until now every build was signed with a new throwaway key, so Android
  refused to install a new version over the old one. From 0.7.1 every build uses the same key. Because 0.7.1's key
  differs from 0.7.0's, you need to uninstall the old app one last time; after that, updates install normally.
- **Fixed: backing out of a file picker hung the phone app** (Shaders tab, Add songs, Open session and the others).
  Backing out now just does nothing, and the progress window only opens once you've picked something.
- **Multi-pass paste**, like Lazy Mixtape Maker's: a Multi-pass switch next to Paste code gives Common, Buffer A-D and
  Image tabs, each with what its iChannel0-3 read (nothing, the music, the keyboard, a buffer, or a picture or video
  clip you pick). Pictures and clips are kept with the shader and named the way Lazy Mixtape Maker names them.
- **Shaders compile the way Lazy Mixtape Maker compiles them**: Lazy Mixtape Maker's song uniforms (iBpm, iBeat,
  iSection, iDrop, iDropTimes and the rest), iFrameRate, the LAZY_MIXTAPE_MAKER define, Cube and Volume passes,
  cubemap and 3D inputs, and its clean-up of pasted code (curly quotes or dashes in comments, Windows line ends,
  WebGL extension lines). Before, shaders using any of these were turned away though Lazy Mixtape Maker takes them.
  A shader that really doesn't compile is still turned away, with the pass, the line and the reason.

## Lazy Mixtape Maker Playlist Helper 0.7.0

**A Shaders tab on both apps: import visuals the way Lazy Mixtape Maker does**

- **Import files…** takes what Lazy Mixtape Maker's own import takes: a Shadertoy ZIP (the browser extension's
  "Export ZIP", pictures included), Shadertoy JSON (one shader or a whole profile export), Shadertoy code (.glsl,
  .frag, .fs, .txt) and MilkDrop presets (.milk, or a ZIP with the preset's textures). Pick several files at once.
  You can also **paste** Shadertoy code, Shadertoy JSON or a MilkDrop preset into the box and press Add.
- Shadertoy code that doesn't compile is turned away with the line and the reason. A visual with the same code as
  one Lazy Mixtape Maker already has isn't added twice. Pictures a Shadertoy shader needs that weren't in the import
  are named; they show as noise until Lazy Mixtape Maker has them.
- **On the computer** the visuals go straight into Lazy Mixtape Maker's own visuals library, laid out the way Lazy
  Mixtape Maker keeps it (pictures and MilkDrop textures included). If Lazy Mixtape Maker is open, close and open it
  again to see them.
- **On the phone** they wait in the app and you can pick them for songs right away. The next **Save pack** carries
  them, and when the computer opens that pack it adds them to Lazy Mixtape Maker's library for good (not only to
  that mix) and says which ones it added.
- The tab lists what you imported, shows a still of a Shadertoy visual when you tap its name, and ✕ takes one off
  the list (on the computer it stays in Lazy Mixtape Maker; on the phone it won't go in the next pack).

## Lazy Mixtape Maker Playlist Helper 0.6.10

**Songs in a Lazy Mixtape Maker project are found the way Lazy Mixtape Maker finds them**

- **Fixed: "The project's file for this song wasn't found"** when previewing songs of a project opened on the
  computer, even though the songs sat in the project's songs folder. The helper only tried the exact path and file
  name saved in the project. Those can be out of date: a full path from another computer or drive, or a copy in the
  songs folder with another name (like "Song (2).mp3"). Now, when they don't lead to the file, the helper searches the
  project's folder (songs folder first) for the same file by its fingerprint, exactly as Lazy Mixtape Maker does when
  it opens the project. That works whatever the file is called and in either kind of slash.
- The same search is used for covers, for Save pack and for packing a project's songs for the phone.
- If a song's file really isn't there, the message says where the helper looked and what to do.

## Lazy Mixtape Maker Playlist Helper 0.6.9

**What each song's video uses, at a glance, and previews that always play with the song**

- **A line under each song** in the list (both apps) says what its video uses: "Own video", "YouTube clip", "External
  video" (your own clip, or a video other than the song's own), or the name of the visual. Songs left on "Let Lazy
  Mixtape Maker choose" have no line.
- **The visual preview and the song go together** in the ✎ box (both apps). Picking a visual starts the song with it;
  changing the visual while the song plays keeps the song going with the new one; **■ Stop the song** stops both, and so
  does the end of the song. Until the song plays, the visual shows a still frame instead of moving to a stand-in
  beat. If the song can't play in the preview (for example a song that's only on the computer, opened on the phone),
  the visual stays still.
- A music video's own picture plays with its sound from the start; clips, YouTube videos and Jaguar loops pause with
  the song.

## Lazy Mixtape Maker Playlist Helper 0.6.8

**The phone keeps working in the background, and the computer never swaps your phone's list for an older one**

- **Fixed: opening a phone pack on the computer could bring back an old version of the mix.** When the pack edits a
  Lazy Mixtape Maker project, the computer lays your list over the project file it finds. If that file was an older
  copy (or a mix made again in Lazy Mixtape Maker), the songs didn't line up: your songs were dropped as "no longer in
  the project", and the file's own songs, including ones you'd taken out, were added back. Now your list wins. Songs
  are also matched by song, file name and artist and title, songs the file lacks are added from the pack, nothing you
  took out comes back unless you say so, and the app warns you (and lets you pick another file) when the project file
  looks like an older copy or is a helper backup.
- **Phone jobs keep running when you switch apps or the screen goes off**: adding and copying songs, saving and
  opening packs, and reading YouTube or Spotify links. A notification shows the progress.
- **A notification when a job is done**, saying how it went or naming the song or file that had a problem (and
  whether it's a local file or a YouTube link). It only comes when you left the app or the job took more than a few
  seconds. Android 13 and later ask once for permission to show notifications.
- If a pack is saved while you're in another app, the notification says so, and the share menu opens when you come
  back to the app.
- Adding one song on the phone now says which song was added.

## Lazy Mixtape Maker Playlist Helper 0.6.7

**Clearer problems, and a progress window on the phone**

- **The "file could not be read" error on the phone is fixed at the source.** Saving a pack used the file you picked
  on the phone before the app's own copy of it. Android can stop letting an app read a picked file (when it's moved,
  renamed, edited or deleted, or lives in a cloud app), and then the whole save stopped with a browser message that
  didn't say which song. Now the phone reads its own copy first, checks every song file before packing, leaves out
  any it can't read, and names them. The rest of the pack still saves.
- **Every problem names the song or file and where it comes from**, on both apps: a local file on the phone, a local
  file on the computer (with its path), a YouTube link (with the link) or a Spotify song matched on YouTube. Each one
  says what went wrong in plain words and what to do, for example "Couldn't download "Synth Band - Night Drive" (a
  YouTube link: …): YouTube (or the internet) couldn't be reached. Check the connection and try again."
- **A progress window on the phone** for adding songs, opening a pack, saving a pack and reading YouTube or Spotify
  links. It shows the overall progress, which step it's on ("Step 3 of 5: Saving the pack on this phone") and the song
  or size it's working on. While songs are copied into the app, **Keep working** closes it and the copying goes on.
- Saving a pack on the computer stops trying the rest of the YouTube songs after five identical failures again (the
  new wording had broken that check).

## Lazy Mixtape Maker Playlist Helper 0.6.6

**Live MilkDrop previews, Jaguar loops, and YouTube videos as visuals**

- **MilkDrop previews run live** on both apps, for the built-in presets and your own. They move to a stand-in beat,
  or to the song when you press **▶ Play the song with it**. They're drawn by Butterchurn, a web copy of MilkDrop, so
  they're close to Lazy Mixtape Maker's but small details can differ. One built-in preset ("Martin - pixies party
  (Hakan mash-up)") can't be converted and shows a note instead.
- **Jaguar CD visuals show a short loop** in place of a still: a 2-second GIF of each of the 90 effects, recorded from
  Lazy Mixtape Maker's own Jaguar engine playing a test beat (about 70 KB each). In the mix they follow the song.
- **A YouTube video as a song's visual**, on both apps: pick **▶ A YouTube video…** under **In the video**, paste the
  link and press **Use this video**. The preview plays it muted. The computer downloads it as an MP4 (up to 1080p)
  into the mix's `clips` folder when it builds the mixtape, saves the project or puts song info into a saved mix, and
  it's tidied like any other clip. Packs from either app carry the link. If a video can't be downloaded, the build
  still finishes, says which one failed, and Lazy Mixtape Maker picks that song's visual; the link stays in the
  session so the next build tries again.

## Lazy Mixtape Maker Playlist Helper 0.6.5

**Pick what plays in the video behind each song, on both apps**

The **✎** song info box has a new **In the video** part. For each song you can pick:

- **Let Lazy Mixtape Maker choose** (the default): it picks a visual when it makes the video, as it always has.
- **A visual from Lazy Mixtape Maker's library**: all 158 built-in ones (Shadertoy, MilkDrop and Jaguar CD) and the
  ones you added to Lazy Mixtape Maker yourself.
- **This song's own video**, for a music video.
- **A video clip of mine…**: any MP4, MKV, MOV, WebM, AVI or M4V. It loops, silent, while the song plays.

The box shows a preview: Shadertoy visuals run live (with a stand-in beat, or with the song itself when you press
**▶ Play the song with it**), clips and music videos play, and the song's title card sits on top the way the mix shows
it. Picked songs show a **✦** line in the tracklist saying what they'll get.

Where the visuals come from:

- **Computer**: the helper reads the visuals you added straight from Lazy Mixtape Maker's own folder
  (`%APPDATA%\LazyMixtapeMaker`, `~/Library/Application Support/LazyMixtapeMaker` or
  `~/.local/share/LazyMixtapeMaker`), with their pictures. It only reads that folder.
- **Phone**: export your visuals in Lazy Mixtape Maker and open the `.lmmshaders` file with **Open session**, or open
  a pack saved on the computer, which carries your whole list of visuals. Pictures over 4 MB that a visual uses stay
  on the computer, so that visual's phone preview may look plain; the mix itself still gets them. The phone
  remembers the list.

Where the choices go:

- **Sessions and song packs** carry the choice, your own visuals' code and pictures, and the clips themselves (in the
  pack's `clips` folder, one copy even when two songs use the same clip).
- **Lazy Mixtape Maker projects**: **Save to project** writes the choice the way Lazy Mixtape Maker keeps it, copies a
  clip into the project's `clips` folder, and brings your own visual along so a computer without it still has it.
  I checked this with Lazy Mixtape Maker's own code: it picks the visual and clip the helper set for each song.
- **The built mixtape folder**: clips are copied into its `clips` folder and the saved session keeps the choices, but a
  `.m3u8` playlist can't carry visuals. After you open the folder in Lazy Mixtape Maker and save the mix, use **Put song
  info into a saved mix…** and the visuals go in with the song info.

Things to know:

- MilkDrop and Jaguar CD visuals can't be previewed live here. On the computer a Jaguar CD visual shows its picture
  when the helper finds Lazy Mixtape Maker's install; otherwise the box says what it is. Lazy Mixtape Maker plays them
  as normal.
- The preview is a close copy of how Lazy Mixtape Maker draws a Shadertoy visual, not Lazy Mixtape Maker itself. The
  title card is close, not exact.
- Picking a visual for some songs in a mix that left every choice to Lazy Mixtape Maker switches it to picking per
  song. The songs you didn't set are still chosen by Lazy Mixtape Maker, so they may come out different from before.
- Clips the helper copied into a project are deleted again when no song uses them. Your own clips, wherever they
  are, are never moved or deleted.

## Lazy Mixtape Maker Playlist Helper 0.6.4

Neither app keeps extra copies of songs once the mixtape is saved.

- **Phone**: the copies the app keeps while you work (so songs survive a switch to another app) are deleted as soon
  as you **Save pack**. The songs then play straight from the saved pack in Documents/LMM Playlist Helper. Opening
  a pack this phone saved makes no copies at all. At start-up the app also clears copies nothing uses, the pack it
  shared from its cache last time, and any save that was cut short. Keep the pack where the app saved it.
- **Computer, opening a pack**: the songs are unpacked straight into the mixtape's own folder (or the project's
  `songs` folder for a Lazy Mixtape Maker project), not a "<name> songs" folder beside the pack. **Build** and saving
  into a project move them into place instead of copying them, and delete any you took off the list. If they did go
  beside the pack (no mixtapes folder set), that folder is removed once it's empty.
- **Computer, Save pack**: YouTube songs downloaded for the pack are deleted once they're in it. Saving another pack
  and **Build** take them out of the saved pack instead of downloading them again.
- **Computer, Build**: songs taken off the list are deleted when they can be got again (YouTube songs, or your own
  songs that are still where they always were). Only a song whose copy is the last one goes to the `removed` folder.
- **Computer, changing a Lazy Mixtape Maker project**: only the newest backup of the project is kept.
- Your own song files, wherever they are, are never moved or deleted.

## Lazy Mixtape Maker Playlist Helper 0.6.3

- The phone app no longer runs under the phone's own bars. The top stays clear of the status bar (time, battery,
  notification icons) and the bottom stays clear of the navigation bar, with the three buttons or the gesture bar,
  so the back, home and switch-apps buttons aren't in the way of the app's controls. The preview player, the song
  info box and drag-to-scroll stop at the bars too.
- Songs keep playing on the phone after you switch to another app and come back. Android sometimes closes an app in
  the background and starts it again when you return; the app used to lose its hold on the songs then and say they
  were on the computer. Now it keeps its own copy of each song you add from the phone and each song in a pack you
  open, so they play, and go into the next pack, after a switch, a restart of the app or a restart of the phone.
  The copies take as much room as the songs; ones the list doesn't use any more are removed when the app starts.
- The mixtape is saved whenever the app goes into the background.

## Lazy Mixtape Maker Playlist Helper 0.6.2

- The desktop's **Save pack** now puts a file in the pack for every song it can, so everything plays on the phone:
  - YouTube songs are packed as files: the copy an earlier build made, or downloaded right then with your download
    settings. Downloads wait in "YouTube downloads (playlist helper)" in your mixtapes folder, so the next pack, and
    building the mixtape folder, don't download them again. **Stop** stops the downloading.
  - Songs already in a Lazy Mixtape Maker project you're editing go in as copies, so the phone can play them. They stay
    the project's songs.
  - The log says how many songs went in and names any that couldn't (for example a YouTube song that was taken down).
- Downloaded YouTube songs keep their YouTube link and picture on the phone, and the phone saves them back into its
  own pack, so packs go back and forth between the two apps with nothing dropped.

## Lazy Mixtape Maker Playlist Helper 0.6.1

- The desktop app has a new **Save pack** button: it saves a song pack (the playlist, song info, cover pictures and
  your own song files) that the phone app opens with **Open session**. YouTube songs stay links. When the pack comes
  back from the phone, songs still in their old place on the computer are used there, not copied again.
- The phone's tracklist is easier to read: each song's title (up to two lines) and artist get their own line with a
  bigger cover, and the buttons sit underneath.
- Songs can be dragged into place on the phone: drag the **⠿** handle on the left, or touch and hold a song. Drag
  near the top or bottom of the screen and the list scrolls, faster the longer you hold there. The ▲ ▼ buttons stay
  for small moves.
- On Android, **Send to desktop** is now called **Save pack**, since it saves the song pack on the phone first and
  then offers to share it. It works the same as before.

## Lazy Mixtape Maker Playlist Helper 0.6.0

**Song info on every song, on both apps**
- A **✎** button on each song in the tracklist opens its song info, like Lazy Mixtape Maker's: cover (the file's own,
  a picture you choose, or none), title and artist.
- **Remove vocals** can be set per song. Lazy Mixtape Maker needs the song split into parts (its Stems download) to
  play it without vocals.

**Find info online**
- **Find info online** searches Apple Music's and Deezer's catalogues for the song and lists the closest matches with
  their covers. Pick the right one with **Use this**, check it, then **Save**. Nothing changes until you do.

**It goes everywhere the song goes**
- Sessions and song packs carry the song info, vocals and the cover pictures, so phone edits arrive on the computer.
- When the desktop builds the folder, the title, artist and cover are written into the copies (never your originals),
  so Lazy Mixtape Maker shows them.
- **Put song info into a saved mix…** writes the info and the vocals setting into a mix you saved in Lazy Mixtape
  Maker from that folder (a playlist can't carry vocals, or covers on WAV files). A backup is made first.
- Projects made in Lazy Mixtape Maker show their song info, and **Save to project** writes changes back. Changing only
  song info or vocals doesn't re-plan the mix.

## Lazy Mixtape Maker Playlist Helper 0.5.0

**Music videos**
- Your own music videos (MP4, MKV, MOV, WEBM, AVI, M4V), the types Lazy Mixtape Maker uses, can now be added on both
  apps, by file, folder or drag and drop. They're copied as they are.
- YouTube music videos are downloaded as MP4 video (up to 1080p) so Lazy Mixtape Maker can show them. Songs stay
  audio. The list marks each one "video" or not. Settings can keep only the sound of videos instead.

**MP3 or FLAC**
- A new setting picks how YouTube songs are saved: MP3 (320 kbps by default) or FLAC. Changing it and building again
  downloads those songs again in the new format; the old files move to `removed`.

**Playlists from YouTube and Spotify, on both apps**
- Paste a YouTube or YouTube Music playlist or album link, or a Spotify playlist, album or song link, on the phone or
  the computer. Spotify songs are matched on YouTube Music by artist, title and length; ones with no good match are
  listed in the log.

**Previews**
- A **▶** button on every search result and every song in the tracklist plays a preview, in a small player under the
  list (it stays on screen at the bottom on a phone). Music videos show their picture.

**Android catches up**
- The phone now takes YouTube playlists and albums, Spotify links, music videos from the phone and previews, the same
  as the desktop. Download settings stay on the computer, which does the downloading.

## Lazy Mixtape Maker Playlist Helper 0.4.0

**One Open button**
- **Open session** now opens everything: a helper session, a song pack from the phone, or a `.lmm` project made by
  Lazy Mixtape Maker. The separate **Edit LMM project** button is gone. Works the same on the computer and the phone.

**Send to desktop always packs (Android)**
- **Send to desktop** no longer asks. It packs the playlist and the phone songs into a `.lmmpack`, saves it on the
  phone in **Documents/LMM Playlist Helper**, then opens the share menu. Cancelling the share keeps the saved file.
- **Open session** on the phone opens that pack again, songs included, so you can keep editing and send it again.
- Opening a `.lmm` project on the phone with Lazy Mixtape Maker's "not a number" values in it no longer fails.

**Choose which copy to keep**
- **Check for duplicates** now lets you pick, for each repeated song, which copy stays (each one says where it comes
  from: YouTube, a file, the phone, or already in the mix), or **Keep them all**. Copies that will go are crossed out.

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
