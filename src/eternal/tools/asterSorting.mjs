#!/usr/bin/env node
// Core 2.5.0: the merge gate for upstream Aster releases (docs/eternal/UPSTREAM.md, "Sorting every Aster release").
//
// Vonn's rule (22 Dec 2026): "Each change to aster should always be considered and put into 3 categories
// 1. Bring to core as is 2. Merge with our current implementation for the best of both 3. Leave out of core,
// but consider for the future if necessary"
//
// Every Aster release gets a sorting file, docs/eternal/aster-sorting/<version>.md: every change from Aster's
// release notes and every file Aster changed, each with its category, and a signed-off line. This script reads
// those files and the git history and says whether a build may contain an Aster release:
//
//   node src/eternal/tools/asterSorting.mjs gate [REV ...]       the build/release check (default REV: HEAD)
//   node src/eternal/tools/asterSorting.mjs check <version> [--head REV]
//   node src/eternal/tools/asterSorting.mjs files <base> <head>  sorting-file rows for every file changed
//   node src/eternal/tools/asterSorting.mjs code <base> <head>   only the files that are real code
//   node src/eternal/tools/asterSorting.mjs plan --eternal REF --main REF [--sorting-ref REF]   (upstream-sync)
//
// Aster's history comes from refs/remotes/origin/main (Core's mirror), refs/remotes/upstream/main and Aster's
// tags fetched into refs/upstream-tags/* (they never become tags in this repo). Only node's own modules are used,
// so the workflows run it without npm ci.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, appendFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SORTING_DIR = "docs/eternal/aster-sorting";
// The Aster release Core forked from (18 Dec 2026). Its sorting file is the baseline: nothing to sort.
export const FORK_BASE = "1.0.0";
export const OWNER_RULE = "Each change to aster should always be considered and put into 3 categories 1. Bring to core as is "
  + "2. Merge with our current implementation for the best of both 3. Leave out of core, but consider for the future if necessary";

// ---------------------------------------------------------------- versions and "real code"

const VERSION_TAG = /^v?\d+(\.\d+)*([-+][0-9A-Za-z.-]+)?$/;
export const isVersionTag = (name) => VERSION_TAG.test(name);

/** Compares two version tags (1.10.0 after 1.9.0; a pre-release before its release). */
export function compareVersions(a, b) {
  const split = (v) => {
    const [core, pre = ""] = v.replace(/^v/, "").split(/[-+]/, 2);
    return { parts: core.split(".").map((n) => Number(n) || 0), pre };
  };
  const x = split(a), y = split(b);
  for (let i = 0; i < Math.max(x.parts.length, y.parts.length); i++) {
    const d = (x.parts[i] ?? 0) - (y.parts[i] ?? 0);
    if (d) return d;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

const DOC_FILE = /\.(md|markdown|mdx|txt|rst|adoc)$/i;
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg|tiff?)$/i;
const DOC_NAME = /^(readme|licen[cs]e|copying|changelog|changes|authors|contributors|contributing|code_of_conduct|security|notice|funding)(\.[^/]*)?$/i;
const DOC_DIR = /^(docs?|\.github\/(issue_template|pull_request_template|discussion_template))\//i;

/**
 * Real code is anything but README/docs/markdown/images (Vonn's 2.5.0 plan): a release whose diff holds only
 * those has "no real code" and isn't offered for merging yet.
 */
export function isRealCode(path) {
  const p = path.replace(/\\/g, "/");
  const base = p.split("/").pop() ?? p;
  if (DOC_DIR.test(p) || DOC_FILE.test(p) || IMAGE_FILE.test(p) || DOC_NAME.test(base)) return false;
  if (/^\.github\/(funding\.ya?ml|pull_request_template\.md)$/i.test(p)) return false;
  return true;
}
export const realCodeFiles = (paths) => paths.filter(isRealCode);

// ---------------------------------------------------------------- the sorting file

/** `*` within one folder, `**` across folders, `?` one character; a row ending in `/` covers the whole folder. */
export function globToRegExp(pattern) {
  let p = pattern.trim().replace(/^`|`$/g, "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (p.endsWith("/")) p += "**";
  let out = "";
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === "*" && p[i + 1] === "*") {
      i++;
      if (p[i + 1] === "/") { i++; out += "(?:.*/)?"; } else out += ".*";
    } else if (c === "*") out += "[^/]*";
    else if (c === "?") out += "[^/]";
    else out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}
export const listedBy = (rows, path) => rows.find((row) => globToRegExp(row.file).test(path));

const cells = (line) => {
  const parts = line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/);
  return parts.map((cell) => cell.replace(/\\\|/g, "|").trim());
};
const isSeparator = (row) => row.length > 0 && row.every((cell) => /^:?-{3,}:?$/.test(cell));
const plain = (text) => text.replace(/\*\*|__/g, "").replace(/^`|`$/g, "").trim();
const category = (text) => {
  const m = /^([123])(?:$|[\s.,:;)·-])/.exec(plain(text));
  return m ? Number(m[1]) : null;
};
const FIELD = /^\s*(?:[-*]\s+)?(?:\*\*)?(version|base commit|base|aster commit|signed off|baseline)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*?)\s*$/i;
const PENDING = /^\s*(?:[-*]\s+)?(?:\*\*)?pending(?:\*\*)?\s*:\s*(.*?)\s*$/i;

/** Reads a sorting file's text. Pure: problems are found by checkSorting. */
export function parseSorting(text) {
  const result = {
    found: true, version: "", base: "", baseCommit: "", asterCommit: "", signedOff: "", baseline: "",
    notes: [], notesNone: false, notesHeader: null, files: [], filesHeader: null, pending: null,
    sections: new Set(),
  };
  let section = "";
  let table = [];
  const flush = () => {
    // A table is rows between non-table lines; its header is the row before the separator.
    if (!table.length) return;
    const sep = table.findIndex(({ row }) => isSeparator(row));
    const header = sep > 0 ? table[sep - 1].row.map((c) => plain(c).toLowerCase()) : null;
    const body = sep >= 0 ? table.slice(sep + 1) : table;
    if (section === "notes" && header) {
      result.notesHeader = header;
      for (const { row, line } of body) result.notes.push({ row, line, header });
    } else if (section === "files" && header) {
      result.filesHeader = header;
      for (const { row, line } of body) result.files.push({ row, line, header });
    }
    table = [];
  };
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  lines.forEach((raw, index) => {
    const line = raw.trimEnd();
    if (line.trim().startsWith("|")) { table.push({ row: cells(line), line: index + 1 }); return; }
    flush();
    const heading = /^##\s+(.*)$/.exec(line);
    if (heading) {
      const name = heading[1].toLowerCase();
      section = name.startsWith("release notes") ? "notes" : name.startsWith("files") ? "files" : "";
      if (section) result.sections.add(section);
      return;
    }
    const field = FIELD.exec(line);
    if (field && !section) {
      const key = field[1].toLowerCase();
      const value = field[2].trim();
      if (key === "version") result.version = plain(value);
      else if (key === "base") {
        const m = /^`?([^\s`(]+)`?(?:\s*\(([0-9a-f]{7,40})\))?/i.exec(plain(value));
        result.base = m ? m[1] : "";
        if (m?.[2]) result.baseCommit = m[2];
      } else if (key === "base commit") result.baseCommit = plain(value);
      else if (key === "aster commit") result.asterCommit = plain(value);
      else if (key === "signed off") result.signedOff = value;
      else if (key === "baseline") result.baseline = value;
      return;
    }
    if (section === "files") {
      const pending = PENDING.exec(line);
      if (pending) result.pending = pending[1].replace(/\.$/, "") || "pending";
    }
    if (section === "notes" && /^\s*none\.?\s*$/i.test(line)) result.notesNone = true;
  });
  flush();
  const column = (row, header, ...names) => {
    const at = header.findIndex((h) => names.some((n) => h === n || h.startsWith(n)));
    return at >= 0 ? (row[at] ?? "") : undefined;
  };
  result.notes = result.notes.map(({ row, line, header }) => ({
    change: plain(column(row, header, "change") ?? ""),
    group: plain(column(row, header, "group") ?? ""),
    categoryText: column(row, header, "category"),
    category: category(column(row, header, "category") ?? ""),
    reason: plain(column(row, header, "reason", "why") ?? ""),
    line,
  }));
  result.files = result.files.map(({ row, line, header }) => ({
    file: plain(column(row, header, "file", "path") ?? ""),
    categoryText: column(row, header, "category"),
    category: category(column(row, header, "category") ?? ""),
    note: plain(column(row, header, "note", "reason", "why") ?? ""),
    line,
  }));
  return result;
}

/** Who and when: "Vonn, 22 Dec 2026 2:44 PM ET (...)". */
export function signOffProblem(value) {
  const v = plain(value ?? "");
  if (!v || /^(pending|not yet|tbd|todo|none|no)\b/i.test(v)) return "the Signed off line is missing (it names who signed the sorting off and when)";
  if (!/^[^,]+,\s*\S/.test(v) || !/\b\d{4}\b/.test(v)) {
    return `the Signed off line must name who and when, like "Signed off: Vonn, 22 Dec 2026 2:44 PM ET" (it says "${v}")`;
  }
  return null;
}

/**
 * The problems that keep a release out of Core. `changed` is every file Aster changed between the file's Base and
 * the Aster commit being merged; leave it out to check only the file itself (older releases already merged).
 */
export function checkSorting(sorting, { version, changed } = {}) {
  const problems = [];
  const where = `${SORTING_DIR}/${version}.md`;
  if (!sorting || !sorting.found) return [`${where} is missing: sort Aster ${version} into the three categories first`];
  if (sorting.version !== version) problems.push(`its Version line says "${sorting.version || "nothing"}", not ${version}`);
  const signed = signOffProblem(sorting.signedOff);
  if (signed) problems.push(signed);
  if (sorting.baseline && !/^(no|false)\b/i.test(sorting.baseline)) {
    if (version !== FORK_BASE) problems.push(`only Aster ${FORK_BASE} (the release Core forked from) can be a baseline`);
    return problems;
  }
  if (!sorting.base && !sorting.baseCommit) problems.push("the Base line is missing (the last Aster release already in Core)");

  if (!sorting.sections.has("notes")) problems.push('the "## Release notes" section is missing');
  else if (!sorting.notes.length && !sorting.notesNone) problems.push('no release-note entries (write "None." under the heading if Aster published none)');
  else if (sorting.notes.length) {
    if (!sorting.notesHeader?.some((h) => h.startsWith("category"))) problems.push("the release-notes table has no Category column");
    if (!sorting.notesHeader?.some((h) => h.startsWith("reason") || h.startsWith("why"))) problems.push("the release-notes table has no Reason column");
  }
  for (const note of sorting.notes) {
    const name = note.change || `(line ${note.line})`;
    if (!note.change) problems.push(`release-notes line ${note.line} names no change`);
    if (note.category === null) problems.push(`release note "${name}" has no category (1, 2 or 3)`);
    if (!note.reason) problems.push(`release note "${name}" has no reason`);
  }

  if (!sorting.sections.has("files")) problems.push('the "## Files" section is missing');
  if (sorting.pending) {
    problems.push(`the file list is pending (${sorting.pending}); a pending list is not mergeable`);
  }
  for (const row of sorting.files) {
    if (!row.file) problems.push(`files line ${row.line} names no file`);
    else if (row.category === null) problems.push(`file \`${row.file}\` has no category (1, 2 or 3)`);
  }
  if (!sorting.pending && sorting.sections.has("files") && changed) {
    const unlisted = changed.filter((path) => !listedBy(sorting.files.filter((r) => r.file), path));
    if (unlisted.length) {
      const shown = unlisted.slice(0, 40).map((p) => `\`${p}\``).join(", ");
      problems.push(`${unlisted.length} changed file${unlisted.length === 1 ? " is" : "s are"} not listed: ${shown}${unlisted.length > 40 ? ", …" : ""}`);
    }
  }
  return problems;
}

/** Rows for a sorting file's "## Files" table, category left for the person sorting. */
export function fileRows(paths) {
  return paths.map((p) => `| \`${p}\` | ? | ${isRealCode(p) ? "" : "docs or image"} |`).join("\n");
}

// ---------------------------------------------------------------- git

export function gitOps(cwd = process.cwd()) {
  const run = (args, { allowFail = false } = {}) => {
    try {
      return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
        cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    } catch (error) {
      if (allowFail) return null;
      throw new Error(`git ${args.join(" ")}: ${(error.stderr || error.message || "").toString().trim()}`);
    }
  };
  const ops = {
    run,
    revParse: (ref) => run(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { allowFail: true }) || null,
    isAncestor: (a, b) => {
      try {
        execFileSync("git", ["merge-base", "--is-ancestor", a, b], { cwd, stdio: "ignore" });
        return true;
      } catch { return false; }
    },
    mergeBase: (a, b) => run(["merge-base", a, b], { allowFail: true }) || null,
    changed: (a, b) => {
      const out = run(["diff", "--name-only", "--no-renames", "-z", a, b]);
      return out.split("\0").filter(Boolean);
    },
    refExists: (ref) => run(["rev-parse", "--verify", "--quiet", ref], { allowFail: true }) !== null,
    tags: () => {
      const out = run(["for-each-ref", "--format=%(refname:lstrip=2)%09%(objectname)%09%(*objectname)", "refs/upstream-tags"], { allowFail: true }) || "";
      return out.split("\n").filter(Boolean).map((line) => {
        const [name, object, peeled] = line.split("\t");
        return { name, commit: peeled || object };
      }).filter((t) => isVersionTag(t.name)).sort((a, b) => compareVersions(b.name, a.name));
    },
    readSorting: (version, fromRef) => {
      const path = `${SORTING_DIR}/${version}.md`;
      if (fromRef) {
        const text = run(["show", `${fromRef}:${path}`], { allowFail: true });
        return text === null ? { found: false } : parseSorting(text);
      }
      const full = join(cwd, path);
      return existsSync(full) ? parseSorting(readFileSync(full, "utf8")) : { found: false };
    },
  };
  return ops;
}

/** The commit a sorting file's Base names: its own commit if given, otherwise Aster's tag of that name. */
export function resolveBase(g, sorting, tags) {
  if (sorting.baseCommit) return g.revParse(sorting.baseCommit);
  const tag = tags.find((t) => t.name === sorting.base);
  return tag ? tag.commit : null;
}

/** The newest Aster commit contained in any of `heads`. null when none; throws when Aster's history forks. */
export function newestAsterCommit(g, heads, upstreamRefs) {
  const found = new Set();
  for (const head of heads) for (const ref of upstreamRefs) {
    const base = g.mergeBase(head, ref);
    if (base) found.add(base);
  }
  const list = [...found];
  if (!list.length) return null;
  const top = list.find((c) => list.every((o) => o === c || g.isAncestor(o, c)));
  if (!top) throw new Error(`this build holds two lines of Aster's history (${list.map((c) => c.slice(0, 7)).join(", ")}); sort it by hand`);
  return top;
}

/**
 * The build and release check. Passes when the build holds only the Aster release Core forked from, or when the
 * newest Aster release it holds (and each older one with real code) is sorted, complete and signed off.
 */
export function gate(g, { heads, upstreamRefs, fromRef } = {}) {
  const lines = [];
  const problems = [];
  const fork = g.readSorting(FORK_BASE, fromRef);
  const forkCommit = fork.found ? (fork.asterCommit && g.revParse(fork.asterCommit)) : null;
  const forkProblems = checkSorting(fork, { version: FORK_BASE });
  if (forkProblems.length || !forkCommit) {
    return { ok: false, lines, problems: [`Aster ${FORK_BASE} (the base Core forked from): ${forkProblems.join("; ") || "its Aster commit line is missing or unknown here"}`] };
  }
  let point;
  try { point = newestAsterCommit(g, heads, upstreamRefs); } catch (error) { return { ok: false, lines, problems: [error.message] }; }
  if (!point) return { ok: false, lines, problems: ["no Aster commit found in this build (Aster's main or tags weren't fetched)"] };
  if (point === forkCommit) {
    lines.push(`Aster in this build: ${FORK_BASE} (${point.slice(0, 7)}), the base Core forked from. Nothing to sort.`);
    return { ok: true, lines, problems, version: FORK_BASE, point };
  }
  if (!g.isAncestor(forkCommit, point)) {
    return { ok: false, lines, problems: [`the Aster commit in this build (${point.slice(0, 7)}) doesn't come after ${FORK_BASE}`] };
  }
  const tags = g.tags();
  if (!tags.length) return { ok: false, lines, problems: [`this build holds Aster past ${FORK_BASE} (${point.slice(0, 7)}) but Aster's tags couldn't be read`] };
  const contained = tags.filter((t) => g.isAncestor(t.commit, point));
  const newest = contained[0];
  if (!newest) return { ok: false, lines, problems: [`no Aster release tag is contained in ${point.slice(0, 7)}`] };
  const version = newest.name;
  lines.push(`Aster in this build: ${version}${point === newest.commit ? "" : ` and Aster's main up to ${point.slice(0, 7)}`}.`);

  // The newest release: the whole check, every file Aster changed since the file's Base.
  const sorting = g.readSorting(version, fromRef);
  let changed;
  if (sorting.found && !sorting.pending) {
    const base = resolveBase(g, sorting, tags);
    if (!base) problems.push(`Aster ${version}: its Base (${sorting.base || sorting.baseCommit || "none"}) isn't a known Aster commit`);
    else if (!g.isAncestor(base, point)) problems.push(`Aster ${version}: its Base (${sorting.base || sorting.baseCommit}) doesn't come before ${point.slice(0, 7)}`);
    else changed = g.changed(base, point);
  }
  for (const p of checkSorting(sorting, { version, changed })) problems.push(`Aster ${version}: ${p}`);
  if (changed) lines.push(`${SORTING_DIR}/${version}.md checked against ${changed.length} changed file${changed.length === 1 ? "" : "s"}.`);

  // Older releases with real code in this build: their own file must be complete and signed off.
  const older = contained.slice(1).filter((t) => compareVersions(t.name, FORK_BASE) > 0);
  for (const tag of older) {
    const previous = tags.find((t) => compareVersions(t.name, tag.name) < 0);
    const code = previous ? realCodeFiles(g.changed(previous.commit, tag.commit)) : ["(no earlier tag)"];
    if (!code.length) { lines.push(`Aster ${tag.name} holds no real code; no sorting needed.`); continue; }
    for (const p of checkSorting(g.readSorting(tag.name, fromRef), { version: tag.name })) problems.push(`Aster ${tag.name}: ${p}`);
  }
  return { ok: problems.length === 0, lines, problems, version, point };
}

/**
 * What upstream-sync should do (it acts on the answer; this only reads). The newest Aster tag not yet in Core is
 * offered when its diff holds real code, or when Aster's main holds real code past it (code that came after the
 * tag). A release with no real code is skipped and checked again next run: nothing marks it done.
 */
export function plan(g, { eternal, main, sortingRef = eternal }) {
  const tags = g.tags();
  const mainSha = main ? g.revParse(main) : null;
  if (!tags.length) return { action: "none", summary: "No Aster release tags yet." };
  const tag = tags[0];
  const label = (sha) => {
    const t = tags.find((x) => x.commit === sha);
    return t ? `${t.name} (${sha.slice(0, 7)})` : sha.slice(0, 7);
  };
  if (g.isAncestor(tag.commit, eternal)) {
    let summary = `Aster ${tag.name} is already merged into eternal.`;
    if (mainSha && !g.isAncestor(mainSha, eternal)) {
      const base = g.mergeBase(eternal, mainSha);
      const code = base ? realCodeFiles(g.changed(base, mainSha)) : [];
      summary += code.length
        ? ` Aster's main has ${code.length} changed code file${code.length === 1 ? "" : "s"} past it with no release tag yet; waiting for Aster to tag a release.`
        : " Aster's main has moved past it with no real code.";
    }
    return { action: "none", version: tag.name, summary };
  }
  const base = g.mergeBase(eternal, tag.commit);
  if (!base) return { action: "none", version: tag.name, summary: `Aster ${tag.name} shares no history with eternal; merge it by hand.` };
  const tagFiles = g.changed(base, tag.commit);
  let head = null;
  let headKind = null;
  if (realCodeFiles(tagFiles).length) { head = tag.commit; headKind = "tag"; }
  else if (mainSha && mainSha !== tag.commit && g.isAncestor(tag.commit, mainSha) && realCodeFiles(g.changed(base, mainSha)).length) {
    head = mainSha; headKind = "main";
  }
  if (!head) {
    const shown = tagFiles.slice(0, 10).map((p) => `\`${p}\``).join(", ") || "nothing";
    return {
      action: "skip", version: tag.name, base, baseLabel: label(base),
      summary: `Aster ${tag.name} has no real code against ${label(base)} (changed: ${shown}${tagFiles.length > 10 ? ", …" : ""}). `
        + "Skipped and not marked done: the next run checks again, and opens the draft once code arrives under this tag or on Aster's main.",
    };
  }
  const files = g.changed(base, head);
  const code = realCodeFiles(files);
  const between = tags.slice(1).filter((t) => !g.isAncestor(t.commit, eternal) && g.isAncestor(t.commit, head))
    .filter((t) => {
      const previous = tags.find((x) => compareVersions(x.name, t.name) < 0);
      return !previous || realCodeFiles(g.changed(previous.commit, t.commit)).length > 0;
    }).map((t) => t.name);
  const sorting = g.readSorting(tag.name, sortingRef);
  let changed;
  if (sorting.found && !sorting.pending) {
    const fileBase = resolveBase(g, sorting, tags);
    if (fileBase && g.isAncestor(fileBase, head)) changed = g.changed(fileBase, head);
  }
  const problems = checkSorting(sorting, { version: tag.name, changed });
  if (sorting.found && !sorting.pending && !changed) problems.push("its Base isn't a known Aster commit before this release");
  return {
    action: "pr", version: tag.name, branch: `upstream/${tag.name}`, head, headKind, base, baseLabel: label(base),
    tagCommit: tag.commit, files, code, between,
    sorting: { found: !!sorting.found, complete: problems.length === 0, problems },
  };
}

// ---------------------------------------------------------------- command line

function cli(argv) {
  const [command, ...rest] = argv;
  const g = gitOps();
  const flag = (name) => {
    const at = rest.indexOf(name);
    if (at < 0) return undefined;
    const value = rest[at + 1];
    rest.splice(at, 2);
    return value;
  };
  const summary = (text) => { if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`); };
  const upstreamRefs = () => ["refs/remotes/origin/main", "refs/remotes/upstream/main"].filter(g.refExists)
    .concat(g.tags().map((t) => t.commit));

  if (command === "gate") {
    const heads = rest.length ? rest : ["HEAD"];
    const result = gate(g, { heads, upstreamRefs: upstreamRefs() });
    const out = ["### Aster sorting gate", "", ...result.lines.map((l) => `- ${l}`)];
    if (result.ok) out.push("", "Passed: every Aster release in this build is sorted and signed off.");
    else {
      out.push("", "**Not mergeable.** Vonn's rule: every Aster release is sorted into the three categories before it reaches Core "
        + `(docs/eternal/UPSTREAM.md). Fix these in ${SORTING_DIR}/:`, "", ...result.problems.map((p) => `- ${p}`));
      for (const p of result.problems) console.log(`::error title=Aster sorting::${p.replace(/\n/g, " ")}`);
    }
    console.log(out.join("\n"));
    summary(out.join("\n"));
    return result.ok ? 0 : 1;
  }
  if (command === "check") {
    const version = rest[0];
    if (!version) { console.error("usage: check <version> [--head REV]"); return 2; }
    const tags = g.tags();
    const head = flag("--head") ?? tags.find((t) => t.name === version)?.commit;
    const sorting = g.readSorting(version);
    let changed;
    if (head && sorting.found && !sorting.pending) {
      const base = resolveBase(g, sorting, tags);
      if (base) changed = g.changed(base, head);
    }
    const problems = checkSorting(sorting, { version, changed });
    if (!head) problems.push(`no commit to check the file list against (fetch Aster's tags into refs/upstream-tags/ or pass --head)`);
    console.log(problems.length ? problems.map((p) => `- ${p}`).join("\n") : `${SORTING_DIR}/${version}.md is complete and signed off.`);
    return problems.length ? 1 : 0;
  }
  if (command === "files" || command === "code") {
    const [base, head] = rest;
    if (!base || !head) { console.error(`usage: ${command} <base> <head>`); return 2; }
    const files = g.changed(base, head);
    console.log(command === "files" ? fileRows(files) : realCodeFiles(files).join("\n"));
    return 0;
  }
  if (command === "plan") {
    const result = plan(g, { eternal: flag("--eternal") ?? "origin/eternal", main: flag("--main"), sortingRef: flag("--sorting-ref") });
    console.log(JSON.stringify(result));
    return 0;
  }
  console.error("usage: asterSorting.mjs gate|check|files|code|plan (see the top of this file)");
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try { process.exitCode = cli(process.argv.slice(2)); } catch (error) {
    console.log(`::error title=Aster sorting::${error.message}`);
    process.exitCode = 1;
  }
}
