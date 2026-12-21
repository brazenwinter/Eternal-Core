# Design rules for Core

Two standing rules from Vonn (19 Dec 2026). They apply to every Core change.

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
2. **Anything visually new is mocked up before it's built** (Claude's phone-viewable preview boards since 19 Dec). A new screen, component,
   badge, icon or animation gets a Gemini mock-up first; it's built only from the signed-off joint
   list (Vonn's tour notes, Claude's review and Gemini's mock-ups). Reusing an existing Aster
   component in its existing style doesn't need a mock-up.

When a later decision adds an override, add it to the list above.
