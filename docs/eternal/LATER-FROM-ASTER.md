# Left out of Core for now (category 3)

Vonn's rule (22 Dec 2026), in his words: "Each change to aster should always be considered and put into 3 categories
1. Bring to core as is 2. Merge with our current implementation for the best of both 3. Leave out of core, but
consider for the future if necessary"

This page keeps category 3: each Aster change Core left out, why, and when to look at it again. Every sorting file in
[aster-sorting/](aster-sorting/) feeds it; when a release is sorted, its category 3 changes are added here. When one of the
"look again" conditions comes true, bring the change back for sorting (it goes through the same three categories and
Vonn's sign-off), then move its entry to "Brought in later" below.

## From Aster 1.1.0 (sorted and signed off by Vonn, 22 Dec 2026 2:44 PM ET)

| Change | Why it was left out | Look again when |
|---|---|---|
| HowLongToBeat | Core has its own HowLongToBeat: a hidden page reader, time to beat on the game page and in Now Playing. | Core's reader breaks or misses many games and Aster's finds them; or Aster's shows something Core's doesn't. |
| Per-game HDR | Core already handles HDR: Keep HDR on, and HDR per game in Game settings. | Core's HDR switching fails on games where Aster's works, or Aster adds HDR options Core lacks. |
| Steam purchases not available | Core keeps its own Buy (the 2.5.0 plan: Core's Buy must survive the merge). Aster dropped buying inside the app. | Core's Buy stops working, or Steam's rules make buying inside Core a risk to the account. |
| Controller shortcuts screen | Core has its own Shortcuts page (Settings › Controllers › Shortcuts, 2.3.0), built on Core's control rules. | Aster's screen covers shortcuts Core's can't make. |
| Spotify lists in full | Spotify code leaves Core after the merge (signed off 22 Dec); YouTube Music is Core's music source. | Vonn wants Spotify back. |
| Mascot nods | Core draws its own orb in place of Aster's mascot. | Aster mode could show it (Aster mode brings Aster's marks back), or the orb gets a music reaction of its own. |
| Update pop-up | Core has its own update screens: the update mark, and rollback on a bad update. | Core's update notice is missed on the TV, or Aster's pop-up carries something Core's doesn't (such as release notes). |
| Notification banner size | Core's notices have their own size and place (they drop under the clock). | Banners read too small or too large on the TV at 4K. |
| Apps row order | Core's Apps page has its own sections and order. | Core's Apps page gets a row order choice; Aster's code may save the work. |

## From Aster 1.2.0 (sorted and signed off by Vonn, 24 Dec 2026)

| Change | Why it was left out | Look again when |
|---|---|---|
| Spotify and YouTube Music in the widget by L2/R2 | Core's music widget uses L2 and R2 for volume, and Spotify is leaving. | Core gets a second music source. |
| Mascot follows the beat | Core draws its own orb in place of Aster's mascot. | The orb gets a music reaction of its own. |
| Going back keeps your place | Core already keeps your place. | Core loses it on a page where Aster's doesn't. |
| Scrolling artists and albums | Core's own text motion covers it. | Long names are cut on Core's Music pages. |
| Account moved to Settings, Library | Core's Settings has its own order. | Core's Settings are reordered. |
| Spotify silent on some accounts | Spotify's code leaves Core after the 3.3.0 merge. | Vonn wants Spotify back. |
| Spotify stopped at a resolution change | Spotify's code leaves Core after the 3.3.0 merge. | Vonn wants Spotify back. |
| Automatic BIOS download from a public page (code only) | Core's rule: BIOS files come only from his own RomM. | Only if Vonn asks. |
| Steam Controller support turned off (code only) | Core reads the 2026 Steam Controller itself. | Never needed while Core's own support works. |

## From Aster 1.3.0 (sorted 28 Dec 2026, signed off by Vonn 28 Dec 2026 6:08 PM ET)

| Change | Why it was left out | Look again when |
|---|---|---|
| Aster Vision on by default for every game | It goes into games with anti-cheat too. In Core it is off, with a switch per game (settings `eternal.asterVision`) and only where the shared anti-cheat check says clear. | Never, unless Vonn asks. |
| Aster Vision's Vulkan layer in emulators | Core already runs emulators borderless (aster_guards.rs `ASTER_VISION_EMULATORS`). | An emulator needs Core's windows over exclusive fullscreen. |
| Start animation plays on wake | Core plays its own on wake. | Core's wake animation goes. |
| Hold Back to go Home | Vonn's rule: B never means Home. | Vonn changes the rule. |
| Rows of five for wide covers | Core's console pages have their own layout. | Core's console pages are redrawn. |
| OptiScaler's switch for every game | Aster's checks nothing for anti-cheat. Core puts OptiScaler in one game at a time (aster_guards.rs `OPTISCALER_EVERY_GAME`). | Only if Vonn asks. |
| Aster's own performance overlay button | Two overlays would run; Core's wins (aster_guards.rs `ASTER_OVERLAY`, asterGuards.ts `ASTER_OVERLAY_BUTTON`). | Core's overlay goes. |

## From Aster 1.3.5 and 1.3.6 (sorted 29 Dec 2026, signed off by Vonn 29 Dec 2026 6:57 PM ET)

| Change | Why it was left out | Look again when |
|---|---|---|
| Small fixes for the OptiScaler list in Settings | Core hides Aster's OptiScaler rows and has its own page per game. | Core's OptiScaler page is redrawn (4.2.0). |
| OptiScaler starts over with automatic choices (code only) | It would undo choices made by hand (aster_guards.rs `OPTISCALER_START_OVER`). | Never, unless Vonn asks. |
| A look for anti-cheat at every game launch (code only) | It asks Steam's store page online; Core reads Steam's own file on the PC (aster_guards.rs `ASTER_ANTICHEAT_LOOK`). | Core's check calls too many games unsure. |

Not in any Aster release yet: 45 MB of voice recordings on Aster's main (5d1e047, 29 Dec 2026), with no code that uses them.
Look at them when Aster releases its voice assistant.

## Brought in later

| Change | From | Brought in | How |
|---|---|---|---|
| Game launchers drawn twice, and a game's window asked to draw itself before full screen (gaming_mode/session/fixed_picture.rs) | Aster 1.3.0 | Core 3.5.0 | Only where the shared anti-cheat check (eternal/anticheat.rs) already says clear for the window's program; elsewhere, and before the answer is known, Core fills the window as 3.4.0 did (aster_guards.rs `window_picture_allowed`). |
