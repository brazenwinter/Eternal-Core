// Core 2.4.0 (the owner's rule): the YouTube Music sign-in never leaves Core's page. Nothing in Core's music code
// reads YouTube Music's cookies or hands them to yt-dlp (or anything else). This test fails if any music file does.
// Run with: node --test src/eternal/music/noCookies.test.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8").replace(/\r\n/g, "\n");
const walk = (dir) => readdirSync(new URL(dir, root)).flatMap((name) => {
  const path = `${dir}/${name}`;
  return statSync(new URL(path, root)).isDirectory() ? walk(path) : [path];
});

/** Every file that plays, resolves or reads YouTube Music. */
const files = [
  ...walk("src-tauri/src/eternal").filter((path) => /\/(ytm_[^/]+|music_[^/]+|youtube_tv)\.(rs|js)$/.test(path)),
  "src-tauri/src/youtube_music.rs", "src-tauri/src/youtube_audio.rs", "src-tauri/src/provider_visuals.rs",
  ...walk("src-tauri/src").filter((path) => /\/youtube_music[^/]*\.(rs|js)$/.test(path) && !path.includes("/eternal/")),
  ...walk("src/eternal/music").filter((path) => /\.(ts|tsx)$/.test(path)),
  "src/youtubeMusic.ts",
];

/** Ways to read a sign-in's cookies or to pass them on. */
const READS = [
  [/document\.cookie/, "the page's cookies read in script"],
  [/["'`]--cookies/, "a cookies argument (yt-dlp's --cookies or --cookies-from-browser)"],
  [/cookies?[-_]from[-_]browser/i, "yt-dlp's cookies-from-browser"],
  [/CookieManager|GetCookies|cookies_for_url|\.cookies\(\)|cookie_store/, "WebView2's or the HTTP client's cookie store"],
  [/["'`]Cookie["'`]\s*[,:)]/, "a Cookie header set by hand"],
  [/header\(\s*["'`]cookie["'`]/i, "a Cookie header set by hand"],
];

/** The lines of `text` that do one of READS (comments are prose about the rule, not code, and are left out). */
export function cookieReads(text) {
  return text.split("\n").map((line, index) => ({ line: line.replace(/\/\/.*$/, "").replace(/^\s*\*.*$/, ""), at: index + 1 }))
    .flatMap(({ line, at }) => READS.filter(([pattern]) => pattern.test(line)).map(([, what]) => `line ${at}: ${what}`));
}

test("the check catches a cookie read or a cookie handed to yt-dlp", () => {
  for (const line of ['command.arg("--cookies-from-browser").arg("edge");', 'args.push("--cookies", path);', "const jar = document.cookie;",
    'request.header("Cookie", value)', "let all = webview.cookies_for_url(url);"]) assert.ok(cookieReads(line).length > 0, line);
  // Prose, and dropping a Cookie header from a copied list, are fine.
  assert.equal(cookieReads("// nothing here reads a cookie or passes --cookies to yt-dlp").length, 0);
  assert.equal(cookieReads('if !matches!(name, "host" | "range" | "cookie") {').length, 0);
  assert.equal(cookieReads('message.split(". Use --cookies").next()').length, 0);
});

test("no music file reads YouTube Music's cookies or passes them on", () => {
  assert.ok(files.length > 20, `only ${files.length} files found`);
  const found = files.flatMap((path) => cookieReads(read(path)).map((line) => `${path} ${line}`));
  assert.deepEqual(found, []);
});

test("Aster 1.2's ways of asking with the account stay off (3.3.0)", () => {
  assert.match(read("src-tauri/src/eternal/aster_guards.rs"), /pub const YOUTUBE_ACCOUNT_AUDIO: bool = false;/);
  const account = read("src-tauri/src/youtube_account.rs");
  for (const way of ["web", "tv"]) {
    assert.match(account, new RegExp(`pub\\(super\\) async fn ${way}\\([^{]*\\{\\n\\s*if !crate::eternal::aster_guards::YOUTUBE_ACCOUNT_AUDIO \\{ return None; \\}`), way);
  }
});
