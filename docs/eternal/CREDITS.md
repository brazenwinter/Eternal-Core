# Credits for code and data Core adapts from other projects

Core (GPL-3.0-or-later) is a fork of Aster (see UPSTREAM.md). Beyond Aster, it adapts these, with their notices kept here.

## Scarlett (Quick Resume, Core 2.1.0; Steam downloads, Core 2.3.0; Xbox messages, Core 3.5.0)

Core's Quick Resume (src-tauri/src/eternal/resume.rs) follows the approach of Scarlett's Quick Resume
(https://github.com/Eltarras/scarlett, C#): suspending a game's processes with `NtSuspendProcess`, pushing their memory
to the page file, keeping commit free before a launch, waiting for the window to answer on resume. Core's code is its
own Rust. Adapted closely, from `Scarlett/Services/FrameLimiter/AntiCheatCheck.cs`: the anti-cheat file, folder, program
and library names (`marker`, `anticheat_program`, `anticheat_module`) and the protected-games list (`ONLINE`, whose
first 22 entries are Scarlett's; the rest are Core's own additions).

Core 2.3.0's Steam downloads (src-tauri/src/eternal/steam_remote.rs, steam_install.rs, steam_web_read.rs) follow
Scarlett's Steam installer, rewritten in Rust: Steam's Remote Downloads service (`IClientCommService`:
`GetAllClientLogonInfo`, `GetClientAppList`, `InstallClientApp`, `SetClientAppUpdateState`, `UninstallClientApp`) with the
signed-in session's Web API token (`/chat/clientjstoken`, renewed by a page load, never used within ten minutes of its
end), form fields with an `input_json` retry on HTTP 400, this PC found by machine name, the evidence that Steam took a
game on, the stub record (`StateFlags` 1026) and quiet Steam restart as the last resort, and the record's failure codes.
From `Scarlett/Services/Downloads/SteamRemoteClient.cs`, `SteamRemoteData.cs`, `SteamInstaller.cs` and
`Scarlett/Services/Library/SteamWebToken.cs`, `SteamCommunity.cs`.

Core 2.4.0 adds, from the same files: Scarlett's passes in Scarlett's order (the sign-in cookie's own token, the games
page's `webapi_token`, the store's `pointssummary/ajaxgetasyncconfig`, the chat page last), the account the Steam app on
this PC is signed in to (`loginusers.vdf`, as `SteamCommunity.LocalUserId`), and the Downloads check's read of this PC
in Steam's list (after `SteamRemoteProbe.cs`) in src-tauri/src/eternal/steam_check.rs.

Core 3.5.0's Xbox messages (src-tauri/src/eternal/xbox_messages.rs, src/eternal/friends/XboxChat.tsx and xboxMessages.ts)
were learned from Scarlett's Xbox friends: messages read from Xbox's messaging service (`xblmessaging.xboxlive.com`, the
inbox and one conversation), sent through the message outbox (`msg.xboxlive.com`, contract 3), with the Xbox sign-in the
app already holds. Core's code is its own Rust and TypeScript; it adds the switch that starts off, the look after each send
before it says Sent, and leaves out the live chat connection, party chat and invites. Like Scarlett, Core says plainly
that this way in is not approved by Microsoft and may stop working.

```
MIT License

Copyright (c) 2026 Hussein Eltarras

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## What came with Aster 1.2.0 (Core 3.3.0)

Aster credits its own sources in the repo's [CREDITS.md](../../CREDITS.md), which Core keeps. These are new in Core with 3.3.0. The
license is the one the files in this repo state; where no file here states one, it says so.

Part of Core's program or its installer:

| Component | What it does in Core | License, and where it's stated |
|---|---|---|
| Aurelia 0.7.0 by Drackrath (`src-tauri/vendor/aurelia-steam`, with small changes: the name on Steam's sign-in, one Steam Cloud file at a time) | Direct Steam downloads, the QR sign-in, Steam's cloud saves | GPL-3.0-or-later; commits up to 065782b MIT, first based on SteamFlow (its `LICENSE`, `Cargo.toml`). aurelia-steam-vent, -vent-core, -cdn GPL-3.0-or-later; -vent-crypto and the -vent-proto crates MIT (its `README.md`) |
| Code ported from Efxlve Launcher (`src-tauri/src/ubisoft_direct/`) | Direct Ubisoft downloads | GPL-3.0 (`ubisoft_direct/mod.rs`; GPL-3.0-only in CREDITS.md) |
| Code ported from Maxima (`src-tauri/src/ea_offers.rs`) | Finding installed EA games | GPL-3.0 (CREDITS.md) |
| Requests and rules from Aeri, ytm-rs (`src-tauri/src/youtube_account.rs`) | A song's audio with an account: off in Core | GPL-3.0 (that file) |
| yt-dlp/ejs with astring and meriyah (`src-tauri/src/youtube_embedded.rs`) | The backup player's embedded route | Unlicense, MIT, ISC (that file) |
| libvirtualgamepad 0.1.0-beta.10, Chase Payne; only its catalog file is bundled, as signed for Vibepollo | The Xbox One controller driver, installed only when asked for | MIT; Vibepollo GPL-3.0 (`resources/ControllerDrivers/xbox-one/LICENSE.txt`, `NOTICE.txt`) |
| usbip-win2 0.9.8.1, Vadym Hrynchyshyn, drivers only | The Xbox 360 controller driver, installed only when asked for | BSD-2-Clause (`resources/ControllerDrivers/xbox-360/LICENSE.txt`) |
| Microsoft Visual C++ runtime (`src-tauri/lib`, `resources/AMDPlayHub`: msvcp140, vcruntime140, vcruntime140_1) | Runs Core and Aster's AMD helper without a separate install | Microsoft's own terms; no license file here |

Downloaded from their own sites when a feature needs them, never bundled:

| Component | When | License |
|---|---|---|
| xbased 1.4.4 by crazyriddler | Setting up the original Xbox, or Move to xbased | GPL-3.0-or-later (`public/licenses/Emulator-Marks.txt`, which also covers its icon) |
| xemu 0.8.139 (kept from Core 3.2.0) | An original Xbox already set up with it | Not stated here |
| mGBA 0.10.5, MesenCE 2.2.1, melonDS 1.1; the melonDS DS core 1.4.0 | Installing that emulator from Core | Not stated here |
| Cemu graphic packs (release 991) | A Wii U game's graphics packs on Forge | Not stated here |
| Cheat and patch lists: libretro-database, PeterDelta/PCSX2, CWCheat-Database-Plus, Sharkive, vita3k-patches, NXCheatCode, switch-cheats-db, ibnux/switch-cheat | A game's cheats and patches | Not stated here |
| ScummVM's game list | Naming ScummVM games | Not stated here |

Not used in Core, though Aster has them: RetroBIOS (BIOS files come only from his own RomM) and the hltb-dataset list (Core has its
own times).

## What came with Aster 1.3.0 (Core 3.5.0)

Aster's own new credits (ILDaviz's contributions, Aster Vision and what it learned from MangoHud, the Vulkan loader, ReShade
and Borderless Gaming) are in the repo's [CREDITS.md](../../CREDITS.md), which Core keeps and ships.

| Component | What it does in Core | License, and where it's stated |
|---|---|---|
| Aster Vision by LoZazaMastro, https://github.com/LoZazaMastro/Aster (`src-tauri/in-game/`, `in_game*.rs`), changed for Core | Drawing over a game in exclusive fullscreen: off for every game, a switch per game, only where the anti-cheat check is clear | GPL-3.0-or-later with section 7 terms (`src-tauri/in-game/NOTICE.md`, shipped as Aster-Vision-NOTICE.md) |
| Aster 1.3's OptiScaler removal after a crash, ported into `src-tauri/src/eternal/optiscaler.rs` | Takes OptiScaler out of a game that crashed at once with it | GPL-3.0 (the repo's LICENSE) |

## Shop window add-ons (Core 3.5.0, 3.4.0 tour item 17)

Licences checked before bundling: both allow shipping inside Core (GPL-3.0). uBlock Origin Lite is GPL-3.0 like Core itself; autoconsent
is MPL-2.0, which may be combined with GPL code and is shipped unmodified with its licence.

| Component | What it does in Core | License, and where it's stated |
|---|---|---|
| uBlock Origin Lite by Raymond Hill (gorhill) and contributors, https://github.com/uBlockOrigin/uBOL-home (source: https://github.com/gorhill/uBlock, `platform/mv3`) | Blocks ads in Core's shop window, loaded as a browser add-on in the shops' own WebView2 profile; off for a site he allows in the window's X sheet. Taken from its own release by the Windows build (`scripts/eternal/fetch_ublock_lite.py`, pin in `src-tauri/resources/ShopAddons/ublock-lite.json`) | GPL-3.0 (`src-tauri/resources/ShopAddons/uBlock-Origin-Lite-LICENSE.txt`, shipped in `ShopAddons`) |
| autoconsent by DuckDuckGo, https://github.com/duckduckgo/autoconsent, npm `@duckduckgo/autoconsent` 19.6.0, `dist/autoconsent.standalone.js` unmodified (`src-tauri/vendor/autoconsent/`) | Answers cookie prompts in Core's shop window with the most private choice and hides one that can't be refused; never accepts. Off for a site he allows | MPL-2.0 (`src-tauri/vendor/autoconsent/LICENSE`, shipped as `licenses/autoconsent/LICENSE`) |
| SponsorBlock's data by Ajay Ramachandran and contributors, https://sponsor.ajay.app/ (API: https://wiki.sponsor.ajay.app/w/API_Docs) | Core 4.0.0: the sponsor times Core's YouTube page skips (sponsorblock.rs, yt_skip.js); asked by hash prefix, never bundled, kept in memory for an hour. Credited in the page's X sheet ("Sponsor times: SponsorBlock, CC BY-NC-SA 4.0") | CC BY-NC-SA 4.0 (data licence stated on sponsor.ajay.app) |

## Game guides on the second screen (Core 4.0.0)

| Component | What it does in Core | License, and where it's stated |
|---|---|---|
| RetroAchievements guides wiki by its authors, https://github.com/RetroAchievements/guides/wiki | The Guide page on the monitor: a game's guide read from GitHub when needed and kept in Core's own folder (`Guides/RetroAchievements`), never bundled; every page names its author and links to the guide; pictures load from where they are hosted. A list of page names and RetroAchievements game ids is made at build time (`scripts/eternal/ra_guides_index.mjs`, `src/eternal/guides/raIndex.ts`) | GPL-3.0 (the wiki's own licence, https://github.com/RetroAchievements/guides) |
