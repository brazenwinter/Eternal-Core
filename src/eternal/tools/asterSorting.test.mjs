// Core 2.5.0: the merge gate for Aster releases (asterSorting.mjs). Each Aster release is sorted into Vonn's three
// categories before it reaches Core; these tests hold the checker and the "no real code" rule to that.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import {
  checkSorting, compareVersions, FORK_BASE, gate, gitOps, globToRegExp, isRealCode, parseSorting, plan, realCodeFiles,
  signOffProblem,
} from "./asterSorting.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const sorted = ({ version = "1.2.0", base = "1.0.0", signed = "Vonn, 23 Dec 2026 1:00 PM ET", notes, files, pending } = {}) => [
  `# Aster ${version}`,
  "",
  `- Version: ${version}`,
  `- Base: ${base}`,
  signed === null ? "" : `- Signed off: ${signed}`,
  "",
  "## Release notes",
  "",
  "| Change | Group | Category | Reason |",
  "|---|---|---|---|",
  ...(notes ?? ["| New thing | Library | 1 | Nothing of Core's there |", "| Steam route | Stores | 2 | Core has its own route |"]),
  "",
  "## Files",
  "",
  pending ? `Pending: ${pending}` : "",
  "",
  "| File | Category | Note |",
  "|---|---|---|",
  ...(files ?? ["| `src/a.ts` | 1 | |", "| `src/new/` | 2 | the new folder |", "| `*.md` | 3 | |"]),
  "",
].join("\n");

test("a complete, signed-off file passes, with folder and pattern rows covering files", () => {
  const s = parseSorting(sorted());
  assert.equal(s.notes.length, 2);
  assert.deepEqual(checkSorting(s, { version: "1.2.0", changed: ["src/a.ts", "src/new/deep/b.rs", "README.md"] }), []);
});

test("a missing sorting file fails", () => {
  const problems = checkSorting({ found: false }, { version: "1.2.0" });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /aster-sorting\/1\.2\.0\.md is missing/);
});

test("a file Aster changed that the list doesn't name fails", () => {
  const problems = checkSorting(parseSorting(sorted()), { version: "1.2.0", changed: ["src/a.ts", "src-tauri/src/steam.rs"] });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /1 changed file is not listed: `src-tauri\/src\/steam\.rs`/);
});

test("an entry without a category fails, in the notes and in the files", () => {
  const notes = checkSorting(parseSorting(sorted({ notes: ["| New thing | Library |  | a reason |", "| Other | Stores | 4 | a reason |"] })),
    { version: "1.2.0", changed: [] });
  assert.ok(notes.some((p) => /"New thing" has no category/.test(p)));
  assert.ok(notes.some((p) => /"Other" has no category/.test(p)), "only 1, 2 or 3 count");
  const files = checkSorting(parseSorting(sorted({ files: ["| `src/a.ts` | ? | |"] })), { version: "1.2.0", changed: ["src/a.ts"] });
  assert.deepEqual(files, ["file `src/a.ts` has no category (1, 2 or 3)"]);
});

test("a note without a reason fails", () => {
  const problems = checkSorting(parseSorting(sorted({ notes: ["| New thing | Library | 1 |  |"] })), { version: "1.2.0", changed: [] });
  assert.deepEqual(problems, ['release note "New thing" has no reason']);
});

test("a missing or empty sign-off fails; it must say who and when", () => {
  for (const signed of [null, "", "pending", "Vonn"]) {
    const problems = checkSorting(parseSorting(sorted({ signed })), { version: "1.2.0", changed: [] });
    assert.equal(problems.length, 1, `signed off: ${signed}`);
    assert.match(problems[0], /Signed off line/);
  }
  assert.equal(signOffProblem('Vonn, 22 Dec 2026 2:44 PM ET ("yes")'), null);
});

test("a pending file list is not mergeable", () => {
  const problems = checkSorting(parseSorting(sorted({ pending: "Aster's code isn't out yet.", files: [] })), { version: "1.2.0", changed: ["src/a.ts"] });
  assert.deepEqual(problems, ["the file list is pending (Aster's code isn't out yet); a pending list is not mergeable"]);
});

test("the Version line must match the file, and only the fork base is a baseline", () => {
  assert.ok(checkSorting(parseSorting(sorted({ version: "1.3.0" })), { version: "1.2.0", changed: [] }).some((p) => /Version line/.test(p)));
  const fake = parseSorting("- Version: 1.2.0\n- Baseline: yes\n- Signed off: someone, 1 Jan 2027\n");
  assert.deepEqual(checkSorting(fake, { version: "1.2.0" }), [`only Aster ${FORK_BASE} (the release Core forked from) can be a baseline`]);
});

test("Aster 1.0.0 is the baseline: signed off by the fork, nothing to sort", () => {
  const base = parseSorting(read("../../../docs/eternal/aster-sorting/1.0.0.md"));
  assert.match(base.baseline, /^yes/);
  assert.equal(base.asterCommit, "26fd69a1f1d664982c6a77a0a204aee988a4b3f7");
  assert.match(base.signedOff, /^the fork itself, 18 Dec 2026/);
  assert.deepEqual(checkSorting(base, { version: "1.0.0" }), []);
});

test("Aster 1.1.0: 95 notes sorted 52/34/9 and signed off by Vonn, file list pending so not mergeable", () => {
  const s = parseSorting(read("../../../docs/eternal/aster-sorting/1.1.0.md"));
  assert.equal(s.notes.length, 95);
  const counts = { 1: 0, 2: 0, 3: 0 };
  for (const n of s.notes) counts[n.category]++;
  assert.deepEqual(counts, { 1: 52, 2: 34, 3: 9 });
  assert.ok(s.notes.every((n) => n.reason), "every note has a reason");
  assert.equal(s.notes.find((n) => n.change === "Steam Friends widget").category, 1, "moved to 1 by Vonn");
  assert.match(s.signedOff, /^Vonn, 22 Dec 2026 2:44 PM ET/);
  assert.deepEqual(checkSorting(s, { version: "1.1.0", changed: ["README.md"] }),
    ["the file list is pending (Aster's code for 1.1.0 isn't published yet); a pending list is not mergeable"]);
  const later = read("../../../docs/eternal/LATER-FROM-ASTER.md");
  for (const n of s.notes.filter((x) => x.category === 3)) assert.ok(later.includes(n.change), `${n.change} is on LATER-FROM-ASTER.md`);
});

test("real code is anything but README, docs, markdown and images", () => {
  for (const p of ["README.md", "docs/setup.txt", "docs/eternal/x.json", "CHANGELOG", "LICENSE", "src/assets/logo.png",
    "art/hero.webp", ".github/ISSUE_TEMPLATE/bug.yml", "src/locales/notes.md"]) assert.equal(isRealCode(p), false, p);
  for (const p of ["src/a.ts", "src-tauri/src/lib.rs", "src-tauri/Cargo.toml", "package.json", ".github/workflows/ci.yml",
    "src/styles.css", "src-tauri/tauri.conf.json"]) assert.equal(isRealCode(p), true, p);
  assert.deepEqual(realCodeFiles(["README.md", "src/a.ts"]), ["src/a.ts"]);
});

test("rows match like globs and versions sort like versions", () => {
  assert.ok(globToRegExp("src/**/*.json").test("src/locales/it/a.json"));
  assert.ok(globToRegExp("src/**/*.json").test("src/a.json"));
  assert.ok(!globToRegExp("src/*.ts").test("src/x/a.ts"));
  assert.ok(globToRegExp("`src/emulation/`").test("src/emulation/a/b.rs"));
  assert.ok(compareVersions("1.10.0", "1.9.0") > 0);
  assert.ok(compareVersions("v1.1.0", "1.1.0-beta") > 0);
});

// ---------------------------------------------------------------- with a real git history

function history() {
  const dir = mkdtempSync(join(tmpdir(), "core-aster-sorting-"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "core.autocrlf=false",
    "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=aster", ...args], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const write = (path, text) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
  const commit = (message) => { git("add", "-A"); git("commit", "-q", "--allow-empty", "-m", message); return git("rev-parse", "HEAD"); };
  git("init", "-q");
  write("src/a.ts", "export const a = 1;\n");
  write("README.md", "Aster\n");
  const base = commit("1.0.0");
  git("update-ref", "refs/upstream-tags/1.0.0", base);
  git("update-ref", "refs/remotes/origin/main", base);
  git("checkout", "-q", "-b", "eternal");
  write("docs/eternal/aster-sorting/1.0.0.md", read("../../../docs/eternal/aster-sorting/1.0.0.md").replace(/26fd69a1f1d664982c6a77a0a204aee988a4b3f7/, base));
  write("src/eternal/core.ts", "export const core = true;\n");
  commit("Core");
  const aster = (message, files) => {
    git("checkout", "-q", "aster");
    for (const [path, text] of Object.entries(files)) write(path, text);
    const sha = commit(message);
    git("update-ref", "refs/remotes/origin/main", sha);
    git("checkout", "-q", "eternal");
    return sha;
  };
  const refs = (g) => ["refs/remotes/origin/main", ...g.tags().map((t) => t.commit)];
  return { dir, git, write, commit, aster, refs, done: () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* a temp folder left behind is harmless */ } } };
}

test("the gate passes a build that holds only the base Core forked from (today's eternal, and slice branches)", (t) => {
  const h = history();
  t.after(h.done);
  const g = gitOps(h.dir);
  const result = gate(g, { heads: ["eternal"], upstreamRefs: h.refs(g) });
  assert.equal(result.ok, true, result.problems.join("; "));
  assert.equal(result.version, "1.0.0");
});

test("a code-less release is skipped, not marked done, and offered once code arrives on main or under a moved tag", (t) => {
  const h = history();
  t.after(h.done);
  const g = gitOps(h.dir);
  const readme = h.aster("1.1.0 readme", { "README.md": "Aster 1.1.0\n" });
  h.git("update-ref", "refs/upstream-tags/1.1.0", readme);
  let next = plan(g, { eternal: "eternal", main: "refs/remotes/origin/main" });
  assert.equal(next.action, "skip");
  assert.match(next.summary, /no real code/);
  assert.match(next.summary, /not marked done/);
  // Merging the README-only tag anyway is caught by the gate: 1.1.0 isn't sorted.
  assert.equal(gate(g, { heads: ["eternal", readme], upstreamRefs: h.refs(g) }).ok, false);

  // Code lands on Aster's main with no new tag: the draft is opened for 1.1.0 with main as its head.
  const code = h.aster("1.1.0 code", { "src/a.ts": "export const a = 2;\n", "src/new/b.rs": "fn b() {}\n" });
  next = plan(g, { eternal: "eternal", main: "refs/remotes/origin/main" });
  assert.equal(next.action, "pr");
  assert.equal(next.headKind, "main");
  assert.equal(next.head, code);
  assert.equal(next.branch, "upstream/1.1.0");
  assert.deepEqual(next.code.sort(), ["src/a.ts", "src/new/b.rs"]);
  assert.equal(next.sorting.complete, false);
  assert.match(next.sorting.problems[0], /is missing/);

  // Aster moves the tag onto the code: the head is the tag now.
  h.git("update-ref", "refs/upstream-tags/1.1.0", code);
  next = plan(g, { eternal: "eternal", main: "refs/remotes/origin/main" });
  assert.equal(next.headKind, "tag");
  assert.equal(next.head, code);
});

test("the gate needs the newest release sorted against every changed file, and older code releases signed off", (t) => {
  const h = history();
  t.after(h.done);
  const g = gitOps(h.dir);
  const v12 = h.aster("1.2.0", { "src/a.ts": "export const a = 2;\n", "src/new/b.rs": "fn b() {}\n", "README.md": "1.2.0\n" });
  h.git("update-ref", "refs/upstream-tags/1.2.0", v12);
  h.git("merge", "-q", "--no-ff", "--no-edit", v12);
  assert.match(gate(g, { heads: ["eternal"], upstreamRefs: h.refs(g), fromRef: "eternal" }).problems.join(), /1\.2\.0\.md is missing/);

  h.write("docs/eternal/aster-sorting/1.2.0.md", sorted());
  h.commit("Sort Aster 1.2.0");
  let result = gate(g, { heads: ["eternal"], upstreamRefs: h.refs(g), fromRef: "eternal" });
  assert.equal(result.ok, true, result.problems.join("; "));
  assert.equal(result.version, "1.2.0");

  // 1.3.0 adds a file the 1.3.0 list forgets: not mergeable. Its plan says the same.
  const v13 = h.aster("1.3.0", { "src-tauri/src/friends.rs": "fn f() {}\n", "src/a.ts": "export const a = 3;\n" });
  h.git("update-ref", "refs/upstream-tags/1.3.0", v13);
  h.write("docs/eternal/aster-sorting/1.3.0.md", sorted({ version: "1.3.0", base: "1.2.0", files: ["| `src/a.ts` | 1 | |"] }));
  h.commit("Sort Aster 1.3.0");
  const offered = plan(g, { eternal: "eternal", main: "refs/remotes/origin/main" });
  assert.equal(offered.action, "pr");
  assert.equal(offered.sorting.complete, false);
  result = gate(g, { heads: ["eternal", v13], upstreamRefs: h.refs(g), fromRef: "eternal" });
  assert.equal(result.ok, false);
  assert.match(result.problems.join(), /`src-tauri\/src\/friends\.rs`/);

  // An older release that holds code but whose file lost its sign-off fails too.
  h.write("docs/eternal/aster-sorting/1.3.0.md", sorted({ version: "1.3.0", base: "1.2.0", files: ["| `src/` | 1 | |", "| `src-tauri/` | 2 | |"] }));
  h.write("docs/eternal/aster-sorting/1.2.0.md", sorted({ signed: null }));
  h.commit("1.2.0 loses its sign-off");
  result = gate(g, { heads: ["eternal", v13], upstreamRefs: h.refs(g), fromRef: "eternal" });
  assert.deepEqual(result.problems, ["Aster 1.2.0: the Signed off line is missing (it names who signed the sorting off and when)"]);
});

test("the workflows run the gate: build check, release check, and drafts from the six-hourly sync", () => {
  const build = read("../../../.github/workflows/build-check.yml");
  assert.match(build, /asterSorting\.mjs gate/);
  const release = read("../../../.github/workflows/release.yml");
  assert.match(release, /asterSorting\.mjs gate/);
  const sync = read("../../../.github/workflows/upstream-sync.yml");
  assert.match(sync, /asterSorting\.mjs plan/);
  assert.match(sync, /Sort first: Aster/);
  assert.match(sync, /draft=true/);
  assert.ok(!/gh pr merge|pulls\/[^\s]*\/merge/.test(sync), "the sync never merges anything");
});
