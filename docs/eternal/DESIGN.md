# Design rules for Core

Standing rules from Vonn. They apply to every Core change. (Rules 1 and 2: 19 Dec 2026; rule 3: 24 Dec 2026.)

**Rule 3 (24 Dec 2026, his words): "Nothing should ever be saved to OneDrive I don't use it".** Nothing Core writes for
itself goes to a Windows known folder (Documents, Videos, Pictures, Music, Desktop), because OneDrive's folder backup can
move those into OneDrive. Core's own files go under `%LOCALAPPDATA%\Core` (`src-tauri/src/eternal/core_folders.rs`:
`root()`, `captures()`, `tour_reports()`, `profiles()`), and any path that runs through a OneDrive folder is refused, even
one he picks (captures, backups: `chosen_ok()`, page side `src/eternal/system/folders.ts`). What Core saved in the old
places is copied once, never moved or deleted, and the old places are still read. Emulators keep their data where they
always have; Core only reads both Documents folders to find it (`emulator_documents()`). New code that writes a file asks
core_folders where, never `document_dir()`, `video_dir()`, `FOLDERID_Documents`/`Videos`/`Pictures` or `%USERPROFILE%`.

1. **Follow Aster's design language unless Vonn has said otherwise.** Layouts, components,
   motion and spacing stay as Aster has them. His overrides so far:
   - Core naming and Core's marks (the living Core orb replaces Aster's eye and «aster» wordmark).
   - Crimson accent (#E0314A) on AMOLED black (#000000).
   - A starfield wherever black shows.
   - Orbit (19 Dec): Aster's navigation menu, renamed, wraps round; tab names can be turned off. The Core
     logo opens the Activities panel (no pill); For you is Jarvis, with the Jarvis core.
   - The Core logo in the top bar is the round 2.5D orb, its ball the Moon that follows the D-pad; the keyhole
     is kept for boot and wake, Searching and other big moments, and the two morph round the heart (19 Dec,
     1.3.0 boards). The bigger top bar: 32 px page icons, a 32 px orb disc, a 44 px divider, a 26 px clock.

   - Platform focus edges (1.3.0, Vonn's 1.2.0 tour list): no edge at rest; a focused game's border takes its
     platform's colour (Steam/PC white, Nintendo red, PlayStation blue, Xbox green, VR purple #B44CFF, Sega a
     lighter blue, other retro orange, Epic and GOG black with a grey hairline). The Library's Complete tab
     draws Core Legacy's six-stone Mastery edge instead, still when animations are off.
   - Aster mode (Settings › General) brings Aster's own marks and look back.
   - One chrome (signed off 20 Dec, 1.4.0): every active tab, filter and Orbit destination is the dark
     smoked-glass pill with a short crimson bar under it (`.core-pill.is-active`, src/eternal/ui/glass.css);
     everything else muted grey; depth from charcoal tones (#0e0e10, #131315, #1b1b1e), not borders; no blue,
     cyan, orange or pink outlines. A focused card or row keeps the crimson ring and the short white line.
     Platform focus edges above still apply to game tiles.
   - 1.4.0 (signed off 20 Dec): Orbit in three zones split by hairlines (Gaming, Media & Social, System), where you are
     the smoked-glass pill with the crimson bar; Activities drops down from the clock (R3), the clock crimson for
     unseen notices and pulsing for important ones; the calmer logo (no trail or disc, one sway then rest, sparks
     only on Play and at most one row spark in 30 s, music as waveform rings round the heart); VR edges (VR only
     purple, VR optional white with a slow purple flicker, tools none); the install mark as a glass strip on the
     tile with a white Install pill on focus; Home's running game shows its line in green, no dot.
   - Streaming and Chat (signed off 20 Dec, built in 1.4.0): black with the stars and no blurred art behind; posters
     without badges or borders; Discover and Library in six columns with glass filter pills; a title's page leads with
     a solid white Play or Resume, the rest dark glass; Ways to Watch rows are one target with a quiet Best Match badge.
     Discord sits on charcoal panels with no outlines, a white pill beside the open server and the player's dock at
     the foot of the first column.
   - Store (signed off 19 Dec, built in 1.3.0): Steam capsules take the white focus of Steam's platform colour;
     buttons and rows keep the crimson ring; Buy's prices are in crimson. Aster mode keeps Aster's own store.
   - Control Center (signed off 20 Dec, 1.4.0, T14ControlCenter/T13Perf/T13NowPlaying): Quick settings tiles are
     borderless dark slate (#1d1e22) with the label and value on one line, the detail under it and the slider under
     that; Show all › sits in the card header. Notifications have no bell: a crimson count pill beside the title and
     three roomy rows. The right stick turns widget pages; the D-pad stops at the edge.
   - Game page (signed off 20 Dec, built in 1.4.0): time to beat is "12/32 Hours", drawn as Aster draws the
     achievements figure beside it, with HowLongToBeat's breakdown in Details; the achievements bar takes Core Legacy's
     tier colours as it fills (grey, crimson from 50%, gold from 75%, crimson to gold from 90%, the six stones at 100%).
   - Emulation box art (option 2, signed off 20 Dec, built in 1.4.0): portrait tiles, Core's own console banner at the
     top over clean art, a cropped North American scan where no clean art exists; Aster mode and "Box scans as they
     are" keep the scans.
   - Store, 1.4.0 (T14Store and T13Buy, signed off 20 Dec): the Store tab's icon is a shopping bag with Steam's mark
     inside; the deal of the day is one wide artwork fading into a dark scrim on the left; shown titles drop ™ and ®
     (the game's page and receipts keep Steam's name); ratings read "61% Positive"; shelf tiles carry only the
     discount and the final price over a soft bottom shade, the hero keeps the struck-through price; the store's
     sections use the smoked-glass pill; rows end in a "See all →" card (Core's ring, not Steam's white). Buy's three
     ways read "Cheapest • <shop>", "Steam" and "Key Site • <site>".
   - Music (signed off 20 Dec, built in 1.4.0): tabs Home, Library, Podcasts with Search on Y; the player is deep
     charcoal smoked glass with a faint wash of the cover's colour and a crimson Play/Pause; full-screen now playing
     keeps the cover, title and artist in one smoked-glass card with a waveform for progress and a lighter clock;
     search is pure black with a dark-glass box. Small PC / UP / YT badges mark where music comes from.
   - Buttons and the footer (signed off 20 Dec, 1.4.0, T14MediaButton): every button means the same everywhere (A
     select, B back, X or ☰ options, Y search and hold Y to talk, View + Menu picture in picture, the capture button
     capture, Guide the Control Center), so the app's footer is a slim pill at the bottom right showing only a
     screen's unusual actions, for about four seconds after arriving; Home, Library and the Store show none
     (src/eternal/footer/SlimHint.tsx). Dialogs keep their own footer.
   - Shell, 2.0.0 (the 1.4.0 tour, signed off 20 Dec; T15Controls, T15Activities, T15Header, T15Library): one controller
     scheme outside games (L3 Orbit / hold Home, R3 Activities / hold its page, hold View Settings, X options, Y search /
     hold Y Jarvis in a small panel under the bar, L2/R2 list ends, Home twice game and Core). Activities grows out of the
     header: the bar takes on its smoked glass (rgb 28 28 31 / .72, blur 18) and the glass pours down under the clock with
     rounded inner corners, Now / Today / Earlier, the Canon Events countdowns first; the Activities page is a 50 rem list
     on the stars with All / Downloads / Updates / Notices. A new notice is Activities opened for one row from the clock.
     Canon Events is a slim strip on the bar's bottom edge (garland at Christmas, snow line in winter). Settings has one
     "Customization" category (Vonn, after the sign-off: "Customize or Customization"; a noun like General, Library,
     Video). With Show tab names off, the Library's and Emulation's tabs are icons except the
     one you're on. Apps: no tint over the stars.
   - Game page, 2.0.0 (1.4.0 tour, T15Game, signed off 20 Dec): five tiles in one row on every game in the library,
     Play or Install (the lighter tile with a white icon square), Achievements with the tier bar, Forge, Controller,
     Options; time to beat, Mark as complete, Game settings, Artwork and theme, DLC, the Mods profile and Uninstall (red,
     last) live in Options, a sheet at the right of the page with one row after another. Store pages, Game Pass's
     catalogue and apps keep Aster's buttons.
   - Library install mark, 2.0.0 (T15Library): only the download icon in a small glass mark at the bottom left of the
     art, its size beside it on focus, nothing under the tile; downloading, a white ring with the percent in the same
     spot (src/eternal/game/DownloadRing.tsx, shared with Home's rail).
   - Emulation banners, 2.0.0: the real console banner, cropped once per console and region from an official box scan,
     never a drawing.
   - Picture in picture (signed off 20 Dec, built in 2.0.0, T15Pip/T15WarpPip): just the picture, in the video's own shape
     with baked-in black bars cut away, rounded corners, no frame, title or bar. Opening the Control Center glides it
     onto the top of the Player card (about 300 ms, Core's ease-out); in Warp it glides to the middle, about half the
     screen's width, with the game's logo above and the crimson line and steps below, then back to its corner. The Sound
     mixer shows games by name and icon and gives the video its own Player row.
   - Control Center, 2.0.0 (1.4.0 tour, signed off 20 Dec, T15Controls/T15Perf): A opens a widget, hold A moves widgets
     (every widget, Core Control's double-width card too: tap A enters it), B back, Start a widget's extended view and
     hold Start its full page (Vonn, after the Mark II sign-off: the extended view is a larger card over the Control
     Center that grows out of the focused card in Core's ease-out, about 280 ms, and shrinks back into it on B; Reduce
     Motion fades it), Y search and hold Y Jarvis, L1/R1 the Control Center's pages, the left stick between widgets and
     the right stick only the focused widget's own pages. Music is the Player. The Performance card is the overlay's
     live preview, one page per level (FPS only, FPS and graph, FPS/CPU/GPU, Full details) with Position (six spots),
     Look, Colour (white, crimson, green, yellow, purple), Lossless Scaling and OptiScaler under it; the overlay over
     games follows Core Legacy's (six spots, transparent look, colours).
   - Warp, 2.0.0: known launchers stay under Warp until the game appears ("Launcher needs you" with A); the close
     cover is solid black from its first frame; the loading line sits under the logo's real box; boot and sleep marks
     stand about 46vh tall.
   - Warp, 2.1.0 (2.0.0 tour, T20Warp): Warp stays in front of a launcher until the game has drawn its first picture
     (never its blank window); the step reads "Starting <launcher>", then "Launcher needs you"; A shows the launcher
     over Warp and B hides it (the prompt sits at the foot of the screen). With a video: logo, video, then the line and
     its step; without one the line sits under the logo. Closing from the Control Center, the black cover comes up
     before the panel closes. The FPS overlay shows only over a game Core launched, once it draws, and never carries
     the approval note (that's the widget's).
   - Big moments at 4K, 2.0.0 (Vonn's TV photos): the boot, sleep and screensaver marks are sized in viewport units
     through the orb's own --core-orb-size (the screensaver orb's box 18vmin, as on T13Saver), so they take the same
     share of the screen at 1080p and 4K, with a softer glow so the mark reads crisp. Holiday picks has no button prompts
     and closes with its opening rise played backwards. Music: a tile with no artwork is its title on a card tinted from
     the title, and a shelf (Speed dial too) shows only once it has something in it. Live TV: the guide steps out of
     sight while a channel plays; A on the banner brings it back.
   - Shell, 2.1.0 (the 2.0.0 tour, signed off 21 Dec, T20Header/T20Activities): the bar stays invisible and gets no glass.
     R3 Activities is one card of its own smoked glass (rgb 28 28 31 / .72, blur 18) that drops straight down from under
     the time and date, its left and right edges on that block's (never narrower than 20 rem, then it grows to the left),
     12 px below, rounded all round, unrolling top edge first; two-line rows, every icon (the countdown's snowflake too) in
     one 40 px column. A new notice is 1.4.0's card (Aster's banner in the chosen theme), centred under the time and date,
     on every page Core draws (the Control Center's own clock while it's out); with Activities open it joins its list.
     L3 again closes Orbit. Canon Events hangs right under the time and date, exactly as wide (Option A). The starfield
     draws every frame again (2.0.0's 8 fps idle step is gone); only a covered field rests.
   - Game page, 2.1.0 (T20Game, "the smaller icon design was perfect"): 1.4.0's row is back, Aster's buttons, Play then
     small icons that open out to their name on focus: Achievements, Options, Forge, Controller. Stats as in 1.4.0.
     Options is a wide sheet sitting exactly above the trailers and art row (its edges, 16 px above it): "Options" and the
     game's name on one line, the time to beat at the left, the rows in three columns; the page dims. "Artwork and
     theme" is Customization, a link to Settings › Customization, which then starts with that game's Artwork, Game theme
     and Launch curtain.
   - Jarvis, 2.1.0 (T20Jarvis): one die, the d6, a 2.5D cube in charcoal glass with pips in the accent colour, the same at
     rest, rolling (three hops in about 0.9 s) and in the corner of the game it picked. "Surprise me" is said once (the
     title on the die); the card is the die alone, "Roll the die" under it; after the roll "The die picked" and Roll again.
   - Club, 2.1.0 (T20Club): every tab is laid out for the whole page: the leaderboard's podium, your standing and latest
     clears on the left and the full table on the right; your crowns large; seven past picks to a row; four events to vote.
   - HDR, 2.1.0: Settings › Video › Keep HDR on (on by default): Windows HDR goes on once at start and stays on; only a
     game set to HDR Off switches it, and every switch is logged.
   - Music, 2.1.0 (2.0.0 tour, T20Music, signed off 21 Dec): YouTube Music's own layout for a TV. Tabs Home, Search,
     Library, Podcasts (Search a full tab again). Home: YouTube Music's mood chips, Speed dial as square tiles with the name
     on the art beside Quick picks, then Listen again, Mixed for you and its other shelves. Search: a big rounded bar, recent
     searches with their art, history rows, Explore tiles, moods and genres. Library: YouTube Music's chips (Playlists,
     Songs, Albums, Artists, Podcasts, Uploads) with the order and grid/list on the right showing their current value;
     Uploads with Shuffle (white) and Play all (glass). Podcasts: three Continue listening cards, New episodes beside Your
     shows. The player is a smoked-glass bar across the foot of the screen with a thin progress line, Start for the full
     player. When YouTube Music can't be reached a part says so calmly; an empty part never shows.
   - Picture in picture and recording, 2.1.0 (2.0.0 tour, T20Pip/T20Media, signed off 21 Dec): no Windows border and no
     title on the video; it docks onto the Player card in games too and stays on top of everything; View + Menu again
     grows it to 85% of the screen's height with its controls (seek bar with times, title, back 10, Play/Pause in the
     accent with the white line, forward 10, volume, corner, close), and B or View + Menu shrinks it; a Stremio series
     counts down to the next episode in a small card inside the video. Recording: one smoked-glass chip at the top right,
     REC and its timer with "Press to stop", then "Saving…", then the saved clip with its picture and length.
   - Control Center, 2.1.0 (2.0.0 tour, signed off 21 Dec, T20Widgets/T20Resume/T20Pip): one page style, Core's panel
     (#131315, 1.5 rem corners, a 1.625 rem title, charcoal rows with no outlines) for every page and every widget's
     extended view (src/eternal/controlCenter/xpanel.tsx, widgets21.css); every widget is one cell. Widget buttons are value
     buttons: what's set, big, under what it is, small, and a press moves to the next choice ("Top right", "Shuffle off").
     The game slot is Quick Resume while nothing runs (A focuses, A again resumes or plays the page's game, the right stick
     turns games, suspended ones carry the moon mark) and Now Playing while a game runs (achievement progress with the tier
     bar; Start opens the quick performance settings, the old Performance widget's). The Player keeps today's card with the
     content as the focus: a bar between the times, the name under it, A pauses; a video's corner and size are plain values,
     never a drawing. Close game says what it does (Suspends / Closes fully).
   - Control Center, 2.2.0 (2.1.0 tour, signed off 21 Dec, T21Player/T21Overlay; widgets22.css): the Player card is the blend
     of his two Gemini ideas: at rest no buttons, the biggest picture the cell allows, the bar with both times, the name and
     its source; focused, three bare icons (10 s back, pause/play, 10 s on) fade in under the picture, which shrinks only
     enough for them, and a press shows a glass mark over the picture that fades. The PiP icon in the header is the video's
     corner and size (a little screen in that corner, larger with the size); X and Y change it. The D-pad's left and right
     skip on the focused Player card while the left stick still moves between widgets. Now Playing has a second page (right
     stick): the overlay's levels as a list with a live preview in its real corner, then Corner and Skip launchers. A
     suspended game never shows as Now Playing. Quick settings gains Bluetooth beside Sound (Windows' own radio switch).
   - Store, Stremio and Customization, 2.2.0 (the 2.1.0 tour, signed off 21 Dec, T21Stremio/T21Customize): the Store's
     Exclusives tab right after Featured and a "Not on Steam" shelf on Featured. Ways to watch fits one screen: the
     picture is 46% of the screen's height with nothing over it, Play best match, its line and the other ways beside it,
     no second "Ways to watch" title; Play best match fills a ring in the accent over four seconds ("Playing in 3") and
     plays, any button stops it. A game's Options › Customization is one page with Artwork, Game theme and Launch curtain
     side by side, every row showing its value and A moving it on; Settings › Customization stays as it was.
   - Shell, 2.3.0 (the 2.2.0 tour, signed off 22 Dec; T22Library, T22GameView): the Library's and Emulation's tabs move as
     Orbit's (one gliding glass pill with the crimson bar, only the tab you're on shows its name, counts by the grid's
     heading); a game in Quick Resume wears a red line on Home's rail as a running game wears green; a suspended game's
     A opens its page (moon, "Suspended · 12 min ago", Resume); Options slides in from the right, beside the text and above
     the trailers, rows in two columns; Orbit's icons sit centred again (no gap after a folded name).
   - Jarvis, picture in picture and Warp music, 2.3.0 (the 2.2.0 tour, signed off 22 Dec, T22Jarvis/T22PiP): hold Y's panel sits
     under the bar at the left, Jarvis's own mark speaking with the bubble out of it (never the Core logo), a pill saying
     "Home is answering" (green dot) or "Answering here" (grey) and, when Core answered instead, the plain reason under the
     answer; home's answers are spoken in home's own voice (Home Assistant's text-to-speech), never Windows'. The big
     picture-in-picture view is one row with a real focus (10 s back, Pause, 10 s on, Subtitles, Audio, Next, Corner, Full
     screen, Close; the focused one in the accent with the short white line), its controls fade after 10 s leaving only the
     picture, and holding B fills a ring on Close. Picture in picture over Home leaves Home whole. In Warp a playing song's
     card takes the video's place (880 × 300 smoked glass, cover left), fading out as the game starts unless Y keeps it.
   - Music, 2.4.0 (2.3.0 tour, signed off 22 Dec, T23MusicHome/T23MusicLibrary/T23MusicPlayer): Home is rows only, no mood
     chips (moods stay in Search › Explore): Speed dial first (214 px tiles), Quick picks as song cards three tall paged
     sideways, Listen again and the rest. Focus moves by rows, each remembering its place, and the focused row sits a third
     of the way down; the right stick scrolls. The Library is a sections column (Uploads first, each with its count) beside
     the chosen section's whole list (66 px numbered song lines, A to Z with a letter strip, Shuffle and Play all over the
     whole list). Search's ring is the round bar. Album, artist and playlist pages (no board: Aster's collection page in
     Core's colours, the cover blurred behind, a big title, Play, Shuffle and Pin, the tracks, an artist's shelves). The
     full player on Start: a 500 px cover, the song, the progress line and seven round buttons on the left; Up next (and
     Lyrics when the song has them) in a gunmetal panel on the right. X is one sheet everywhere; Start with nothing playing
     is the Music menu (Play from phone, Refresh library).
     2.4.0 (the page player): when YouTube Music pauses because the account plays on another device, the player says so in
     its notice line and its Play button reads "Resume here"; the Sound menu's player row reads "YouTube Music" while it
     plays.
   - Control Center, 2.3.0 (2.2.0 tour, signed off 22 Dec, T22Controls/T22QuickResume/T22Player; widgets23.css): one rule
     for every widget. On a card the left stick and the D-pad only move between widgets, the right stick turns its pages,
     A enters (a card with nothing to press opens its extended view), X opens its options in one sheet from the right
     (options.tsx: moving only moves the focus, A presses, a Close row closes fully on hold A for a second with a ring),
     Start its extended view and hold Start a real page. One page indicator (dots.tsx): grey 8 px dots, the page you're on
     a 22 × 8 px pill in the accent, centred 14 px above the card's foot. Quick Resume's art takes the card's round corners
     and its title has no shadow; Now Playing's pages are the game you're in, then the Quick Resume games (A, then A again,
     switches: yours suspends first); its extended view is nine value tiles, 3 × 3, with the overlay's levels, corner, look
     and colour in the FPS overlay tile's X sheet. The Player is entered with A (focus on Pause), Speed dial puts the cover
     on the left and six pins 3 × 2 on the right. One FPS overlay switch: Off turns it off for the game in front too.
   - Jarvis, 2.5.0 (the 2.4.0 tour, signed off 22 Dec, T24Jarvis): the Jarvis tab is a hub on the stars. At the top his
     ringless mark, his current line in a charcoal bubble with a faint cyan hairline, and one pill, "Home is answering" (green)
     or "Core on its own" (grey); no model named. L1/R1 Today · Home · Play · Talk as smoked-glass pills. Today: a briefing card
     beside four value cards, then "Jarvis suggests" (four picks and Surprise me). Home: charcoal tiles four across, a lit icon
     when on; locks, the garage and the alarm show state only with "A: confirm on your phone". Play: Aster's hero and rail with
     For you, Something short and Finish one as filters. Talk: Hold Y to talk, Type a question, recent rows with "Home" or "TV"
     and the time. The widget's buttons never shrink; its second page is six Home tiles three across.
2. **Anything visually new is mocked up before it's built** (Claude's phone-viewable preview boards since 19 Dec). A new screen, component,
   badge, icon or animation gets a Gemini mock-up first; it's built only from the signed-off joint
   list (Vonn's tour notes, Claude's review and Gemini's mock-ups). Reusing an existing Aster
   component in its existing style doesn't need a mock-up.

When a later decision adds an override, add it to the list above.

## The page frame (3.0.0, review items M2, L1 and L2; board Tour25Bottom)

One stylesheet, `src/eternal/look/frame.css`, kept after every page's own by `look/frame.ts` and scoped to Core's look
(`:root:not(.core-aster-mode)`, so Aster mode keeps Aster's look), says where pages end and what fills them:
- Pages are black. Content runs to the bottom: a fixed page ends 2.25rem up (`--core-page-bottom`), a scrolling list runs to
  the edge, fades over the last 4rem only (`--core-page-mask`) and rests 3rem up at the end of its scroll. Aster's
  `--ui-hintbar-height` is 2.25rem and `--aster-catalog-fade-height` 4rem in Core's look (setup keeps 5.5rem for its footer).
- While the music strip shows, every page ends above it (`--core-page-strip`, from `--core-np-strip-room`).
- Hints: the slim hint only, as text at the bottom right with no box.
- No filled grey boxes on pages: black with a thin outline (`inset 0 0 0 1.5px rgb(244 244 241 / .14)`, `--core-frame-outline`)
  or the focus ring marks a group; a focused group gets no lighter fill. The Control Center's widgets and the options sheets
  stay cards; the drop, notices, the volume pill and the music strip float as black glass with the outline.
- New pages use `.core-page`, `.core-page-scroll` and `.core-group` instead of drawing a frame of their own. A page redrawn
  from a newer signed-off board (Apps, the Jarvis hub) keeps that board's own bottom.
