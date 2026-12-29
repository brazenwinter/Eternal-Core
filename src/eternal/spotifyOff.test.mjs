// Core 3.3.0, as merged into the Eternal fork: upstream turned Aster's own Spotify off for good
// (aster_guards.rs `SPOTIFY_RUNS`, off; services.ts `SPOTIFY_HIDDEN`), but the fork keeps it ON (Aaron, 25 Dec 2026):
// both halves are on together, and the gates every way in still exist so the switch can be turned off again cleanly.
// What YouTube Music, Core and the TV share with its files works without it either way.
// Run with: node --test src/eternal/spotifyOff.test.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";

const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8").replace(/\r\n/g, "\n");
const walk = (dir) => readdirSync(new URL(dir, root)).flatMap((name) => {
  const path = `${dir}/${name}`;
  return statSync(new URL(path, root)).isDirectory() ? walk(path) : [path];
});
/** A Rust file without its tests and comments. */
const code = (path) => read(path).replace(/\n#\[cfg\(test\)\]\nmod \w+ \{[\s\S]*?\n\}/g, "").replace(/^\s*\/\/.*$/gm, "");
/** A Rust function's text, from its signature to the closing brace at its own indent. */
function rust(path, signature) {
  const text = read(path);
  const at = text.indexOf(signature);
  assert.ok(at >= 0, `${path}: ${signature} is gone`);
  const line = text.lastIndexOf("\n", at) + 1;
  const indent = /^\s*/.exec(text.slice(line))[0];
  return text.slice(at, text.indexOf(`\n${indent}}\n`, at));
}
const gated = (path, signature, start) => {
  const body = rust(path, signature);
  const gate = body.search(/if !(crate::eternal::aster_guards::)?SPOTIFY_RUNS\b[^\n]*return/);
  assert.ok(gate >= 0, `${path}: ${signature} asks SPOTIFY_RUNS`);
  assert.ok(body.includes(start) && gate < body.indexOf(start), `${path}: ${signature} asks before ${start}`);
};

test("the switch is on, in both halves (Eternal fork: Aaron keeps Spotify)", () => {
  assert.match(read("src-tauri/src/eternal/aster_guards.rs"), /pub const SPOTIFY_RUNS: bool = true;/);
  assert.match(read("src/eternal/services.ts"), /export const SPOTIFY_HIDDEN = false;/);
});

test("every way Spotify could begin asks the switch first", () => {
  // Restore at start, "prepare" before a play, pairing and a first sign-in all go through `start`; it begins the player and mDNS.
  gated("src-tauri/src/spotify_connect.rs", "fn start(&self, user_requested", "self.load()");
  gated("src-tauri/src/spotify_connect.rs", "fn start(&self, user_requested", "async_runtime::spawn");
  gated("src-tauri/src/spotify_web.rs", "pub fn account_window(", "WebviewWindowBuilder::new");
  gated("src-tauri/src/spotify_web.rs", "fn hidden_web(", "WebviewWindowBuilder::new");
  gated("src-tauri/src/spotify_web.rs", "pub async fn spotify_web_disconnect(", "WebviewWindowBuilder::new");
  gated("src-tauri/src/spotify_web.rs", "pub async fn spotify_web_catalog(", "private_web");
  gated("src-tauri/src/spotify_profile.rs", "async fn exchange(", ".post(");
  gated("src-tauri/src/spotify_profile.rs", "pub async fn spotify_profile_link(", "TcpListener::bind");
  assert.match(rust("src-tauri/src/spotify_profile.rs", "pub fn new(dir: &Path)"), /SPOTIFY_RUNS\.then\(\|\| std::fs::read/);
  // The web player isn't remembered as the one that plays, so no press can open its page.
  assert.match(rust("src-tauri/src/spotify_connect.rs", "pub fn new(path: PathBuf)"), /SPOTIFY_RUNS \{ web_player::recall\(/);
});

test("there is no other way: the player, discovery and Spotify's pages begin in one place each", () => {
  const files = walk("src-tauri/src").filter((path) => path.endsWith(".rs"));
  const where = (pattern) => files.filter((path) => pattern.test(code(path))).map((path) => path.split("/").pop());
  assert.deepEqual(where(/\bDiscovery::builder\(|\bSpirc::new\(/), ["spotify_connect.rs"]);
  const connect = code("src-tauri/src/spotify_connect.rs");
  assert.equal(connect.match(/\bservice\.(run|discover)\(/g).length, 2, "both inside `start`");
  assert.equal(connect.match(/\bself\.(run|discover)\(/g).length, 1, "`discover` goes on to `run`");
  const spotify = files.filter((path) => /\/spotify_/.test(path));
  const windows = spotify.flatMap((path) => (code(path).match(/WebviewWindowBuilder::new\(/g) ?? []).map(() => path.split("/").pop()));
  assert.deepEqual(windows, ["spotify_web.rs", "spotify_web.rs", "spotify_web.rs"], "the three gated above");
});

test("the page asks nothing of it either, not even at each focus", async () => {
  const source = read("src/spotifyConnect.ts");
  assert.match(source, /^const isTauri = inAster && !SPOTIFY_HIDDEN;/m);
  const asked = [];
  const names = ["spotifyWebStatus", "spotifyConnectStatus", "spotifyConnectPlayer", "spotifyConnectQuality", "spotifyConnectQueue", "spotifyProfileStatus"];
  const page = runInNewContext(stripTypeScriptTypes(source).replace(/^import .*$/gm, "").replace(/^export \{.*\};$/gm, "").replace(/^export /gm, "")
    + `;({ ${names.join(", ")} })`, {
    inAster: true, SPOTIFY_HIDDEN: true, invoke: async (command) => { asked.push(command); },
    observeMusicLink: (_link, request) => request, onProviderCatalogCleared: () => {}, api: { log: () => {} }, window: {},
  });
  for (const name of names) await page[name]();
  assert.deepEqual(asked, []);
  assert.match(read("src/App.tsx"), /refreshMusicAccounts = \(\) => Promise\.allSettled\(\[spotifyConnectStatus\(\), spotifyProfileStatus\(\), spotifyWebStatus\(\), youtubeMusicStatus\(\)\]\)/);
});

test("what YouTube Music, the TV and the Windows widget share with it never asks the switch", () => {
  for (const path of ["spotify_pcm.rs", "spotify_network.rs", "youtube_music.rs", "youtube_music_native.rs", "provider_visuals.rs",
    "aster_services.rs", "music_exclusive.rs", "eternal/ytm_native.rs", "eternal/lgtv.rs"]) {
    assert.doesNotMatch(read(`src-tauri/src/${path}`), /SPOTIFY_RUNS/, path);
  }
  for (const path of ["src/views/MediaTab.tsx", "src/views/YouTubeMusicTab.tsx", "src/components/SpotifyArtwork.tsx", "src/spotifyCatalog.ts",
    "src/youtubeMusicCatalog.ts", "src/youtubeMusic.ts"]) assert.doesNotMatch(read(path), /SPOTIFY_HIDDEN/, path);
  // Aster's native equalizer and surround mix are heard by its Spotify player alone, so their settings aren't loaded either.
  // If YouTube Music ever plays through them, `configure_spotify_audio` in lib.rs has to run again.
  const users = walk("src-tauri/src").filter((path) => path.endsWith(".rs") && !/\/spotify_/.test(path))
    .filter((path) => /spotify_equalizer::|\bupmix_(wanted|layout)\b|\bUpmix\b/.test(code(path)));
  assert.deepEqual(users, ["src-tauri/src/lib.rs"]);
  assert.match(rust("src-tauri/src/lib.rs", "fn configure_spotify_audio("), /if !eternal::aster_guards::SPOTIFY_RUNS \{ return; \}/);
});

test("3.4.0: the engine isn't built in unless asked for, and every name it had still answers", () => {
  const cargo = read("src-tauri/Cargo.toml");
  assert.match(cargo, /^spotify = \["dep:librespot"\]$/m);
  assert.match(cargo, /^librespot = \{[^\n]*optional = true \}$/m);
  // Eternal fork (Aaron, 29 Dec 2026): Spotify stays ON, so the fork turns the engine back on by default.
  // Upstream 3.4.0 left `default` unset (off); the fork sets default = ["spotify"].
  assert.match(cargo.slice(cargo.indexOf("[features]"), cargo.indexOf("[lib]")), /^default = \["spotify"\]$/m);
  const lib = read("src-tauri/src/lib.rs");
  for (const [module, file] of [["spotify_web", "web"], ["spotify_connect", "connect"], ["spotify_connect_service", "connect_service"], ["spotify_profile", "profile"]]) {
    assert.match(lib, new RegExp(`feature = "spotify"\\)+\\]\\nmod ${module};`), `${module} needs the feature`);
    assert.match(lib, new RegExp(`not\\(feature = "spotify"\\)\\)*\\]\\n#\\[path = "eternal/spotify_off/${file}\\.rs"\\]\\nmod ${module};`), `${module} has its stand-in`);
  }
  // Every Spotify command the handler lists exists in a stand-in, and answers without librespot.
  const handler = lib.slice(lib.indexOf("generate_handler!["));
  const listed = [...handler.matchAll(/^\s*(spotify_(?:web|connect_service|profile))::(\w+),$/gm)].map(([, module, name]) => [module, name]);
  assert.equal(listed.length, 24);
  const off = { spotify_web: "web", spotify_connect_service: "connect_service", spotify_profile: "profile" };
  for (const [module, name] of listed) {
    const text = read(`src-tauri/src/eternal/spotify_off/${off[module]}.rs`);
    assert.match(text, new RegExp(`#\\[tauri::command\\]\\npub (async )?fn ${name}\\(`), `${module}::${name}`);
  }
  for (const file of ["web", "connect", "connect_service", "profile"]) {
    assert.doesNotMatch(read(`src-tauri/src/eternal/spotify_off/${file}.rs`), /librespot::|crate::spotify_(web|connect|profile)\b/, file);
  }
  assert.match(read("src-tauri/src/spotify_equalizer.rs"), /#\[cfg\(not\(feature = "spotify"\)\)\]\nconst SAMPLE_RATE: u32 = 44_100;/);
});
