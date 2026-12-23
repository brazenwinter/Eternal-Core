# Credits for code and data Core adapts from other projects

Core (GPL-3.0-or-later) is a fork of Aster (see UPSTREAM.md). Beyond Aster, it adapts these, with their notices kept here.

## Scarlett (Quick Resume, Core 2.1.0; Steam downloads, Core 2.3.0)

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
