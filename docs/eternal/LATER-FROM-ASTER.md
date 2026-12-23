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

## Brought in later

None yet.
