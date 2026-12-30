# Credits

Aster is designed and developed by [LoZazaMastro](https://github.com/LoZazaMastro).

## Acknowledgments

Aster is a modified fork of [Mantel](https://github.com/jarto666/mantel) by [jarto666](https://github.com/jarto666) and contributors. The derived code is distributed under the included GPL-3.0-or-later license.

Aster's handling of game windows in Gaming Mode (focus, fullscreen, overlays) follows the behaviour of [Gamescope](https://github.com/ValveSoftware/gamescope) by Valve (BSD-2-Clause), reimplemented for Windows. No Gamescope code is included.

[ILDaviz](https://github.com/ILDaviz) contributes code to Aster through [pull requests](https://github.com/LoZazaMastro/Aster/pulls?q=is%3Apr+author%3AILDaviz): [installing into the default games folder before it exists](https://github.com/LoZazaMastro/Aster/pull/64), [the Control Center over a game at every screen scale](https://github.com/LoZazaMastro/Aster/pull/59), [signing in to Windows automatically for Gaming Mode](https://github.com/LoZazaMastro/Aster/pull/60), and [the first version of the Lossless Scaling integration](https://github.com/LoZazaMastro/Aster/pull/45).

**Aster Vision** is the in-game drawing engine of Aster, by LoZazaMastro. Whoever reuses it keeps its name and its credit: the terms are in [NOTICE.md](src-tauri/in-game/NOTICE.md).

Core 3.5.0 contains Aster Vision by LoZazaMastro, https://github.com/LoZazaMastro/Aster, changed for Core (based on Aster Vision): it is off for every game, turned on per game, and never where Core's anti-cheat check is not clear.

Aster Vision follows the order of a frame in [MangoHud](https://github.com/flightlessmango/MangoHud) by flightlessmango and contributors (MIT) and the rules of the Khronos [Vulkan loader](https://github.com/KhronosGroup/Vulkan-Loader). The way into Direct3D 11 follows [ReShade](https://github.com/crosire/reshade) by crosire (BSD-3-Clause). Written anew for Aster; no code of theirs is included, except the Vulkan definitions, which come from the Khronos [headers](https://github.com/KhronosGroup/Vulkan-Headers) (Apache-2.0 or MIT).

The way windows are made full screen (frame off, sized to the screen, then maximized) follows [Borderless Gaming](https://github.com/andrewmd5/Borderless-Gaming) by andrewmd5 (GPL-2.0), written again for Aster. No Borderless Gaming code is included.

Parts of Aster come from [Playhub](https://github.com/LoZazaMastro/Playhub) and its plugins, by LoZazaMastro and contributors. Each original project keeps its own license.

## Features and assets

- **Music** and **Cinema** build on [Now Playing](https://github.com/LoZazaMastro/Now-Playing) and [Stremio Plus](https://github.com/LoZazaMastro/Stremio-Plus) for PS5, by LoZazaMastro. The full-screen Music effects reuse the Now Playing formulas (MIT).
- Background music follows the idea of ThemeDeck for Windows, by BrenticusMaximus and LoZazaMastro. «Luce quieta» is the original track that ships with Aster.
- The Gaming Mode launch screen reuses the Playhub animation and its custom logos. News reuses the layout and source catalog of the News plugin by LoZazaMastro.
- The six notification themes come from Playhub Notifications by LoZazaMastro, with motion contributions from Achievements by JokerVerse. Both MIT licenses ship with Aster.
- Discord call handling is inspired by [Steamcord](https://github.com/Necrosiak/Steamcord) by Necrosiak and contributors.
- The personal sections of the Spotify home use the read contract documented by [Spotifast](https://github.com/crmne/spotifast), © 2026 Carmine Paolino (MIT).
- Game themes from YouTube carry a proof-of-origin token that Aster makes itself in a hidden WebView2 page. The steps follow [BgUtils](https://github.com/LuanRT/BgUtils) by LuanRT (MIT), rewritten for Aster.
- The controller in administrator windows follows the approach of EnableUIAccess by Lexikos for [AutoHotkey](https://www.autohotkey.com) (GPL-2.0): a copy that asks for UI Access, signed on the PC itself with a certificate made only for it. Written again for Aster's setup; no AutoHotkey code is included.
- Telling Aster's own sound apart from other programs' WebView2 sound follows [AudioFork](https://github.com/VimukthiPramudantha/AudioFork) by VimukthiPramudantha (MIT): an msedgewebview2.exe session belongs to the first program above it that is not WebView2. Written again for Aster, with a check against recycled process ids.
- When Aster looks up a ROM's details again, a record the player picked stays and only what is missing is filled in, as [Retroscrappy](https://github.com/RetroboxProject/retroscrappy) by RetroboxProject (GPL-3.0) does. No Retroscrappy code is included.
- Starting a Steam game that the open Steam hasn't picked up yet follows [launchme](https://github.com/uxandai/launchme) by uxandai (GPL-3.0-or-later): the game's own program, with its app id in the environment.
- Telling a game's own program apart from its launcher, crash handler, setup or anti-cheat helper follows [Arc](https://github.com/ozaimoglu/arc), © 2026 Arc contributors (MIT): the program must sit in the game's install folder, compared by real path, and a session survives a short handover. Arc's lists of client and helper names are reused in src-tauri/src/game_process.rs.
- A ROM shows the title its own market knows it by, as [RomMeta](https://github.com/divanikus/rom-meta) by divanikus (MIT) keeps regional titles with their releases. No RomMeta code is included.
- GOG achievements read without GOG Galaxy ask for the game's token and the player's language the way [Comet](https://github.com/imLinguin/comet) by imLinguin and contributors (Apache-2.0) does. No Comet code is included.
- Battle.net installs and updates are followed through the Agent's own product.db, read with the field layout of the [Lutris](https://github.com/lutris/lutris) Battle.net reader by the Lutris team (GPL-3.0-or-later). Aster only reads the file; Battle.net does the downloading.
- The power limit of a handheld PC goes through the interface its maker left on it, with the ids and ranges found by [G-Helper](https://github.com/seerge/g-helper) by seerge, [Panel de Control](https://github.com/Hooandee/panel-de-control) by Hooandee and [Lenovo Legion Toolkit](https://github.com/LenovoLegionToolkit-Team/LenovoLegionToolkit) by its team (all GPL-3.0). Written again for Aster.

## Libraries

| Component | Author | License |
|---|---|---|
| [SDL3](https://github.com/libsdl-org/SDL) | Sam Lantinga and contributors | zlib |
| [librqbit](https://github.com/ikatson/rqbit) | Igor Katson | Apache-2.0 |
| [librespot](https://github.com/librespot-org/librespot) | Librespot Org | MIT |
| [Aurelia](https://github.com/Drackrath/Aurelia) 0.7.0 (aurelia-steam, with aurelia-steam-vent and aurelia-steam-cdn; in src-tauri/vendor/aurelia-steam with small changes) | Drackrath and contributors, first based on [SteamFlow](https://github.com/weter11/SteamFlow) | GPL-3.0-or-later (aurelia-steam-vent-crypto and the protobuf crates MIT) |
| [Efxlve Launcher](https://github.com/efxlve/efxlve_launcher) (Ubisoft Demux, CDN download, manifest and file-check code, ported into src-tauri/src/ubisoft_direct/) | efxlve and contributors, after the Demux and CDN notes by YoobieRE and Optima | GPL-3.0-only |
| [Maxima](https://github.com/ArmchairDevelopers/Maxima) (EA catalogue install check and registry path handling, ported into src-tauri/src/ea_offers.rs) | ArmchairDevelopers: battledash, headassbtw and contributors | GPL-3.0 |
| [Lofty](https://github.com/Serial-ATA/lofty-rs) | Serial-ATA and contributors | MIT or Apache-2.0 |
| [wasapi-rs](https://github.com/HEnquist/wasapi-rs) | Henrik Enquist | MIT |
| [Symphonia](https://github.com/pdeljanov/Symphonia) | Philip Deljanov and contributors | MPL-2.0 |
| [sevenz-rust2](https://github.com/hasenbanck/sevenz-rust) | sevenz-rust2 contributors | Apache-2.0 |
| [chd](https://github.com/SnowflakePowered/chd-rs) 0.4.0 | Ronny Chan and contributors | BSD-3-Clause |
| [tauri-plugin-libmpv](https://github.com/nini22P/tauri-plugin-libmpv) | nini22P | MPL-2.0 |
| [three.js](https://threejs.org/) | three.js authors | MIT |
| audible-visuals (Flower and Circle formulas) | audible-visuals authors | Apache-2.0 |
| [Kodi bitstream reader](https://github.com/xbmc/xbmc/tree/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/utils) 21.3 | Team Kodi | GPL-2.0-or-later |
| [marked](https://github.com/markedjs/marked) | Christopher Jeffrey and contributors | MIT |
| [Motion](https://motion.dev/) | Matt Perry | MIT |
| [Zustand](https://github.com/pmndrs/zustand) | Paul Henschel | MIT |
| [QRCode Generator](https://github.com/kazuhikoarase/qrcode-generator) | Kazuhiko Arase | MIT |
| [LiteDB](https://github.com/litedb-org/LiteDB) 4.1.4 | LiteDB contributors | MIT |
| [UplayLibrary](https://github.com/JosefNemec/PlayniteExtensions) (Playnite Ubisoft Connect plugin 2.11) | Josef Nemec and contributors | MIT |
| YamlDotNet · protobuf-net · .NET runtime libraries | their authors | MIT · Apache-2.0 · MIT |

Aster is built with [Tauri](https://tauri.app/), [React](https://react.dev/) and [Rust](https://www.rust-lang.org/).

## Bundled software

Distributed with Aster unmodified, except Cemu, under their own licenses. Versions, checksums and the corresponding source are in the notices installed with Aster.

| Program | Author | License | Used for |
|---|---|---|---|
| [FFmpeg](https://ffmpeg.org/) 9.1, [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) build | FFmpeg developers | GPL-3.0 | Audio and video conversion |
| [Aeri (ytm-rs)](https://github.com/grapedjuice/ytm-rs) | grapedjuice and contributors | GPL-3.0 | How YouTube Music's audio is asked for with an account |
| [yt-dlp/ejs](https://github.com/yt-dlp/ejs) | yt-dlp contributors | Unlicense (bundles astring, MIT, and meriyah, ISC) | YouTube Music playback |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | yt-dlp contributors | GPL-3.0-or-later (Windows build) | Game themes |
| [QuickJS-NG](https://github.com/quickjs-ng/quickjs) 0.18.0 | QuickJS-NG contributors | MIT | Game themes |
| [mpv](https://mpv.io/) (libmpv, [zhongfly](https://github.com/zhongfly/mpv-winbuild) LGPL build) | mpv contributors | LGPL-2.1-or-later | Video player |
| [libmpv-wrapper](https://github.com/nini22P/libmpv-wrapper) 0.1.1 | nini22P | see project | Video player |
| [Anime4K](https://github.com/bloc97/Anime4K) 4.0.1, six GLSL shaders (mode A, HQ) | bloc97 | MIT (the two AutoDownscalePre files: public domain) | Sharper 1080p anime in Stremio (Core) |
| [7-Zip](https://www.7-zip.org/) 26.06 | Igor Pavlov | LGPL-2.1 with the unRAR restriction | RAR texture packs |
| [Cemu](https://github.com/cemu-project/Cemu) 2.6, Aster build with a TV-frame marker | Team Cemu and contributors | MPL-2.0 | Wii U emulation |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) 2.0.4 (sherpa-onnx-c-api.dll) | k2-fsa (Next-gen Kaldi) | Apache-2.0 | Core's own listening (Core 2.5.0) |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) 1.28.2, as built by sherpa-onnx | Microsoft | MIT | Core's own listening (Core 2.5.0) |
| [libvirtualgamepad](https://github.com/Nonary/libvirtualgamepad) 0.1.0-beta.10, signed driver catalog | Chase Payne (Nonary) | MIT | Xbox One controller driver |
| [usbip-win2](https://github.com/vadimgrn/usbip-win2) 0.9.8.1, drivers only | Vadym Hrynchyshyn | BSD-2-Clause | Xbox 360 controller driver |
| [uBlock Origin Lite](https://github.com/uBlockOrigin/uBOL-home) (Chromium build from its own releases; source: [gorhill/uBlock](https://github.com/gorhill/uBlock), platform/mv3) | Raymond Hill and contributors | GPL-3.0 (ShopAddons/uBlock-Origin-Lite-LICENSE.txt) | Blocking ads in Core's shop window (Core 3.5.0) |
| [autoconsent](https://github.com/duckduckgo/autoconsent) 19.6.0, its standalone build | DuckDuckGo | MPL-2.0 (licenses/autoconsent/LICENSE) | Refusing cookie prompts in Core's shop window, the most private choice, never "accept all" (Core 3.5.0) |

Team Cemu does not publish or support Aster's Cemu build. The patch is included with it.

### Controller drivers

Installed only when asked for, from Settings or the setup. Each project's license text is installed next to its files, in `ControllerDrivers`.

- **libvirtualgamepad**, the virtual gamepad driver. Copyright (c) 2026 Chase Payne. MIT License. Aster downloads the driver and its INF from the project's own release, and checks them against a fixed checksum.
- **[Vibepollo](https://github.com/Nonary/Vibepollo)** by Nonary (GPL-3.0). The catalog file of that driver, `VibeshineVhfGamepad.cat`, is the one built and signed for Vibepollo through SignPath Foundation. Aster redistributes it unmodified. Vibepollo does not publish or support Aster.
- **usbip-win2**, the USB/IP host controller driver. Copyright (c) 2021-2026, Vadym Hrynchyshyn. BSD 2-Clause License. The driver files are those of the project's own release, signed by Microsoft, unmodified.
- The Xbox 360 controller Aster presents to that driver was written with [VIIPER](https://github.com/Alia5/VIIPER) by Alia5 (GPL-3.0) as the reference for the controller's USB descriptors and reports. No code of VIIPER is included.

## Downloadable components

Downloaded from their official sources when a feature needs them, and checked against a fixed checksum.

- [Xenia Canary game-patches](https://github.com/xenia-canary/game-patches), for Xbox 360 games.
- The empty Xbox hard disk image from the [xemu project](https://github.com/xemu-project/xemu-dashboard).
- Core 2.5.0: [NVIDIA Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) (int8 ONNX export by the sherpa-onnx project), by NVIDIA, licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), for Core's own listening; downloaded only when you press Download in Core. NVIDIA does not endorse Core. Details: docs/eternal/LICENSES-VOICE.md.
- [OptiScaler](https://github.com/optiscaler/OptiScaler) (GPL-3.0), for the games where the player turns it on, with the licenses of the libraries it includes.
- [xbased](https://github.com/crazyriddler/xbased) by crazyriddler (GPL-3.0-or-later), for original Xbox games, with its game patches and its icon. xbased builds on the work of the [xemu project](https://xemu.app/) and hakuX.
- [xemu](https://github.com/xemu-project/xemu) by the xemu project, for an original Xbox already set up with it: Core keeps it beside xbased. Under its own license.
- Core 3.3.0: [Cemu graphic packs](https://github.com/cemu-project/cemu_graphic_packs), and the cheat and patch lists named in [docs/eternal/CREDITS.md](docs/eternal/CREDITS.md), each read only when a game's cheats or patches are opened or patch updates are on. Each keeps its own license.

## Integrations

Not distributed with Aster. Each keeps its own license.

- [Nile](https://github.com/imLinguin/nile) by imLinguin and contributors (GPL-3.0). Aster reads the Amazon Games account files that earlier versions saved through Nile.
- [AMD ADLX](https://gpuopen.com/adlx/) by Advanced Micro Devices, for display settings on AMD graphics cards. The ADLX license is installed with Aster.
- [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/), which draws Aster's window. The installer gets it from Microsoft when it is missing.

## Emulation

- [RetroAchievements](https://retroachievements.org/) achievements for supported games.
- Console artwork from the [Libretro assets](https://github.com/libretro/retroarch-assets) (CC BY 4.0).
- Emulator logos come from the official projects and identify each emulator. Sources and attributions are in [Emulator-Marks.txt](public/licenses/Emulator-Marks.txt) and [Emulation-Console-Marks.txt](public/licenses/Emulation-Console-Marks.txt).

[RetroBIOS](https://github.com/Abdess/retrobios) is an independent project, not affiliated with Aster.

## Icons, fonts and data

- [Tabler Icons](https://tabler.io/icons) by Paweł Kuna and contributors (MIT), in Settings and Shortcuts.
- [Input Prompts 1.5A](https://kenney.nl/assets/input-prompts) by Kenney (CC0) for the Xbox and PlayStation button glyphs; the PlayStation button mark from [Simple Icons](https://simpleicons.org/) (CC0).
- [Google Sans Flex and Google Sans](https://fonts.google.com/) by Google (OFL-1.1), through Fontsource.
- [Noto Color Emoji](https://github.com/googlefonts/noto-emoji) flags by Google (OFL-1.1).
- Weather from [Open-Meteo](https://open-meteo.com/) (CC BY 4.0).
- DualSense support of PC games from [PCGamingWiki](https://www.pcgamingwiki.com/) (CC BY-NC-SA 3.0) and Steam, read when needed and never redistributed.
- Artist portraits and backgrounds from [Deezer](https://www.deezer.com/), [TheAudioDB](https://www.theaudiodb.com/), [Wikimedia Commons](https://commons.wikimedia.org/) and [Wikipedia](https://www.wikipedia.org/), found through [MusicBrainz](https://musicbrainz.org/) and [Wikidata](https://www.wikidata.org/); biographies link to Wikipedia or Wikidata.
- Game guides on the second screen from the [RetroAchievements guides wiki](https://github.com/RetroAchievements/guides/wiki) by its many authors (GPL-3.0): read when needed, kept in Core's own folder, each page shown with its author and a link to it; pictures load from where they are hosted.
- The [RPCS3](https://github.com/RPCS3/rpcs3) and [RetroAchievements](https://github.com/RetroAchievements/RAWeb) marks identify their integrations and keep their own licenses.
- Sponsor times on Core's YouTube page from [SponsorBlock](https://sponsor.ajay.app/) (CC BY-NC-SA 4.0), asked by a 4-character prefix of the video's hashed id so the video watched isn't sent, kept in memory only.

## Trademarks

Windows, Xbox, PlayStation, Steam, Epic Games, GOG, Ubisoft, Battle.net, Amazon, Spotify, Discord, Stremio and every game name and logo belong to their owners. Aster is not affiliated with or endorsed by any of them.
