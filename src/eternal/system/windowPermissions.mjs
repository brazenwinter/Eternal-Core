// Core 4.0.0 (his 3.5.0 tour, item 1): every window may do what its own code asks of Tauri.
//
// In 3.4.0 and 3.5.0 the monitor's dock could hear the main window but not answer it: its capability file
// (src-tauri/capabilities/core-dock.json) allowed listen and unlisten only, so every press sent with emitTo was refused
// and nothing on the second screen could be selected. This reads the real code, so a new button whose permission was
// forgotten fails windowPermissions.test.mjs instead of failing silently on his PC:
//
// 1. Which windows run Core's page, and with what: every `WebviewWindowBuilder::new(.., LABEL, WebviewUrl::App("index.html?overlay=NAME"))`
//    in src-tauri/src (the label read from its `const`), and the overlay NAME's component in src/main.tsx and
//    src/eternal/media/overlays.tsx. The main window is App.tsx with Core (src/eternal/index.ts).
// 2. What that window's code asks of Tauri: the component's module and every module it imports, statically or with
//    import(), and what they call: listen/once/emit/emitTo (@tauri-apps/api/event), getCurrentWindow() methods
//    (@tauri-apps/api/window), getVersion (@tauri-apps/api/app), invoke("plugin:NAME|command"), Core's own commands
//    (coreApi.ts, plugin "eternal") and the plugins' own packages, for the plugins lib.rs registers.
// 3. What its capability files allow: every src-tauri/capabilities/*.json whose `webviews` names the window, with Tauri's
//    own default sets spelled out below.
//
// Only node's own modules: no Tauri, no build. Small shared modules that every window loads for one helper are not followed
// (`NOT_FOLLOWED`, with why); the main window follows them.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const read = (file) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");

/** Comments out, strings kept (an address like "https://" keeps its slashes). */
export function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}

const kebab = (name) => name.replace(/_/g, "-").replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();

// ---------------------------------------------------------------- what a capability allows

/** Tauri 2's own sets (tauri's core permissions, 2.x): what each `default` holds. */
export const CORE_SETS = {
  "core:default": ["core:app:default", "core:event:default", "core:image:default", "core:menu:default", "core:path:default",
    "core:resources:default", "core:tray:default", "core:webview:default", "core:window:default"],
  "core:event:default": ["core:event:allow-listen", "core:event:allow-unlisten", "core:event:allow-emit", "core:event:allow-emit-to"],
  "core:app:default": ["core:app:allow-version", "core:app:allow-name", "core:app:allow-tauri-version", "core:app:allow-identifier",
    "core:app:allow-bundle-type"],
  "core:window:default": ["get-all-windows", "scale-factor", "inner-position", "outer-position", "inner-size", "outer-size",
    "is-fullscreen", "is-minimized", "is-maximized", "is-focused", "is-decorated", "is-resizable", "is-maximizable", "is-minimizable",
    "is-closable", "is-visible", "is-enabled", "title", "current-monitor", "primary-monitor", "monitor-from-point", "available-monitors",
    "cursor-position", "theme", "is-always-on-top", "internal-toggle-maximize"].map((name) => `core:window:allow-${name}`),
};

/** Every permission a list grants, the sets opened up. */
export function granted(permissions) {
  const out = new Set();
  const add = (permission) => {
    if (out.has(permission)) return;
    out.add(permission);
    for (const inner of CORE_SETS[permission] ?? []) add(inner);
  };
  permissions.forEach((permission) => add(typeof permission === "string" ? permission : permission.identifier));
  return out;
}

/** Whether a grant covers one need. A plugin's own `default` (not core's) counts for all its commands: Core's `eternal`
 *  plugin is built with AllowAllCommands, and libmpv's default allows its whole player. `name:*` is any of a plugin's. */
export function allows(grants, need) {
  if (grants.has(need)) return true;
  const plugin = need.slice(0, need.indexOf(":"));
  if (plugin !== "core" && grants.has(`${plugin}:default`)) return true;
  if (need.endsWith(":*")) return [...grants].some((grant) => grant.startsWith(plugin + ":"));
  return false;
}

export function capabilities(root) {
  const folder = join(root, "src-tauri/capabilities");
  return readdirSync(folder).filter((name) => name.endsWith(".json")).map((name) => {
    const file = JSON.parse(read(join(folder, name)));
    return { file: `src-tauri/capabilities/${name}`, webviews: [...(file.webviews ?? []), ...(file.windows ?? [])], permissions: file.permissions ?? [] };
  });
}

export function grantsFor(caps, label) {
  return granted(caps.filter((cap) => cap.webviews.includes(label)).flatMap((cap) => cap.permissions));
}

// ---------------------------------------------------------------- which windows run Core's page

const rustFiles = (folder) => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => entry.isDirectory()
  ? rustFiles(join(folder, entry.name)) : entry.name.endsWith(".rs") ? [join(folder, entry.name)] : []);

/** Every window built on Core's own page: its label and its overlay name ("" for the main window's page). */
export function pageWindows(root) {
  const windows = [{ label: "main", overlay: "" }];
  for (const file of rustFiles(join(root, "src-tauri/src"))) {
    const text = stripComments(read(file));
    for (const match of text.matchAll(/WebviewWindowBuilder::new\(\s*[^,]+,\s*([^,]+?)\s*,\s*(?:tauri::)?WebviewUrl::App\(\s*(?:"([^"]*)"|&?(\w+))/g)) {
      const [, labelExpr, literal, variable] = match;
      // The page: a literal, or a `let url = format!("...")` just before.
      const url = literal ?? new RegExp(`let\\s+${variable}\\s*=\\s*format!\\(\\s*"([^"]*)"`).exec(text.slice(0, match.index))?.[1];
      const overlay = /[?&]overlay=([\w-]+)/.exec(url ?? "")?.[1];
      if (!url?.startsWith("index.html") || !overlay) continue;
      for (const label of labelsOf(labelExpr, text)) windows.push({ label, overlay, file: relative(root, file).replace(/\\/g, "/") });
    }
  }
  return windows;
}

/** A label: a literal, a constant of the file, or a variable chosen between two constants (`if x { A } else { B }`). */
function labelsOf(expr, text) {
  const literal = /^"([^"]+)"$/.exec(expr.trim());
  if (literal) return [literal[1]];
  const name = expr.replace(/^&/, "").trim().split("::").pop();
  const constant = new RegExp(`const\\s+${name}\\s*:\\s*&str\\s*=\\s*"([^"]+)"`).exec(text);
  if (constant) return [constant[1]];
  const chosen = new RegExp(`let\\s+${name}\\s*=\\s*if[^{]*\\{\\s*([\\w:]+)\\s*\\}\\s*else\\s*\\{\\s*([\\w:]+)\\s*\\}`).exec(text);
  if (chosen) return [chosen[1], chosen[2]].flatMap((each) => labelsOf(each, text));
  return [];
}

// ---------------------------------------------------------------- which code each window runs

function resolveModule(from, spec) {
  const base = resolve(dirname(from), spec);
  for (const candidate of [base, ...[".ts", ".tsx", ".mjs", ".js"].map((ext) => base + ext), join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(candidate) && statSync(candidate).isFile() && /\.(m?[jt]sx?)$/.test(candidate)) return candidate;
  }
  return null;
}

/** The modules a module imports: `import .. from "./x"`, `export .. from "./x"` and `import("./x")`. Types only are skipped. */
export function importsOf(file) {
  const text = stripComments(read(file));
  const out = [];
  for (const [, kind, spec] of text.matchAll(/(?:^|[\s;}])(import|export)\s+(?!type\s)[^"'`;]*?from\s+["'](\.{1,2}\/[^"']+)["']/g)) if (kind) out.push(spec);
  for (const [, spec] of text.matchAll(/(?:^|[\s;])import\s+["'](\.{1,2}\/[^"']+)["']/g)) out.push(spec);
  for (const [, spec] of text.matchAll(/import\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g)) out.push(spec);
  return out.map((spec) => resolveModule(file, spec)).filter(Boolean);
}

/** Shared modules that every window loads for one small helper, and why their own calls are the main window's. */
export const NOT_FOLLOWED = {
  "src/api.ts": "Aster's API: every window logs through it (main.tsx), and its calls are app commands, which no capability gates; its plugin calls (autostart, clipboard, process) are made by the main window's Settings only",
  "src/mock.ts": "the browser stand-in for api.ts, never in Tauri",
};

export function moduleGraph(root, entries, follow = () => true) {
  const seen = new Set();
  const todo = [...entries];
  while (todo.length) {
    const file = todo.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const next of importsOf(file)) if (!seen.has(next) && follow(relative(root, next).replace(/\\/g, "/"))) todo.push(next);
  }
  return [...seen];
}

/** The component an overlay name shows, read from main.tsx and overlays.tsx. */
export function overlayEntries(root, overlay) {
  const main = join(root, "src/main.tsx");
  if (!overlay) return [join(root, "src/App.tsx"), join(root, "src/eternal/index.ts")].filter(existsSync);
  const text = stripComments(read(main));
  const exact = new RegExp(`get\\("overlay"\\)\\s*===\\s*"${overlay}"[^]*?import\\("(\\.[^"]+)"\\)`).exec(text);
  if (exact) return [resolveModule(main, exact[1])];
  // The core-* windows share overlays.tsx: only the component their name returns runs.
  const shared = /get\("overlay"\)\?\.startsWith\("([\w-]+)"\)[^]*?import\("(\.[^"]+)"\)/.exec(text);
  if (!shared || !overlay.startsWith(shared[1])) return [];
  const switcher = resolveModule(main, shared[2]);
  const body = stripComments(read(switcher));
  const component = new RegExp(`name\\s*===\\s*"${overlay}"\\)\\s*return\\s*<(\\w+)`).exec(body)?.[1];
  if (!component) return [];
  const imported = new RegExp(`import\\s*\\{[^}]*\\b${component}\\b[^}]*\\}\\s*from\\s*"(\\.[^"]+)"`).exec(body);
  if (imported) return [resolveModule(switcher, imported[1])];
  // Written in overlays.tsx itself: that function, and the modules it names.
  return [{ file: switcher, part: functionText(body, component) }];
}

function functionText(text, name) {
  const start = text.indexOf(`function ${name}(`);
  if (start < 0) return "";
  let depth = 0;
  for (let at = text.indexOf("{", start); at < text.length; at++) {
    if (text[at] === "{") depth++;
    else if (text[at] === "}" && --depth === 0) return text.slice(start, at + 1);
  }
  return text.slice(start);
}

// ---------------------------------------------------------------- what code asks of Tauri

/** The names a file takes from one of Tauri's packages: `import { a } from`, `({ a }) =>` after import(), `const { a } = await import(..)`. */
function namesFrom(text, pkg) {
  const names = new Set();
  const quoted = pkg.replace(/[/.-]/g, (c) => "\\" + c);
  for (const [, list] of text.matchAll(new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*["']${quoted}["']`, "g"))) list.split(",").forEach((name) => names.add(name.trim().split(/\s+as\s+/)[1] ?? name.trim()));
  for (const [, list] of text.matchAll(new RegExp(`import\\(\\s*["']${quoted}["']\\s*\\)\\s*\\.then\\(\\s*(?:async\\s*)?\\(\\s*\\{([^}]*)\\}`, "g"))) list.split(",").forEach((name) => names.add(name.trim().split(":").pop().trim()));
  for (const [, list] of text.matchAll(new RegExp(`\\{([^}]*)\\}\\s*=\\s*await\\s+import\\(\\s*["']${quoted}["']\\s*\\)`, "g"))) list.split(",").forEach((name) => names.add(name.trim().split(":").pop().trim()));
  names.delete("");
  return names;
}

/** A namespace bound to a package: `import * as x from`, `const x = await import(..)`, `import(..).then((x) =>`. */
function namespacesOf(text, pkg) {
  const quoted = pkg.replace(/[/.-]/g, (c) => "\\" + c);
  const out = new Set();
  for (const [, name] of text.matchAll(new RegExp(`import\\s*\\*\\s*as\\s+(\\w+)\\s+from\\s*["']${quoted}["']`, "g"))) out.add(name);
  for (const [, name] of text.matchAll(new RegExp(`(?:const|let)\\s+(\\w+)\\s*=\\s*await\\s+import\\(\\s*["']${quoted}["']\\s*\\)`, "g"))) out.add(name);
  for (const [, name] of text.matchAll(new RegExp(`import\\(\\s*["']${quoted}["']\\s*\\)\\s*\\.then\\(\\s*(?:async\\s*)?\\(?\\s*(\\w+)\\s*\\)?\\s*=>`, "g"))) out.add(name);
  return out;
}

const called = (text, name) => new RegExp(`(?<![\\w.])${name}\\s*(?:<[^>()]*>)?\\(`).test(text);

const EVENT = { listen: ["core:event:allow-listen", "core:event:allow-unlisten"], once: ["core:event:allow-listen", "core:event:allow-unlisten"],
  emit: ["core:event:allow-emit"], emitTo: ["core:event:allow-emit-to"] };
// A window's event helpers listen (and unlisten when they are stopped).
const WINDOW_EVENTS = new Set(["listen", "once", "onCloseRequested", "onFocusChanged", "onResized", "onMoved", "onScaleChanged",
  "onThemeChanged", "onDragDropEvent"]);

/** A plugin function whose command has another name (@tauri-apps/plugin-process's relaunch() calls `restart`). */
const PLUGIN_COMMANDS = { "process:relaunch": "restart" };

/** What one piece of code asks of Tauri, each need with where it was seen. `plugins`: the plugins lib.rs registers. */
export function needsOf(text, where, plugins) {
  const needs = [];
  const need = (permission, why) => needs.push({ permission, where, why });
  const code = stripComments(text);
  for (const name of namesFrom(code, "@tauri-apps/api/event")) {
    for (const permission of EVENT[name] ?? []) if (called(code, name)) need(permission, `${name}()`);
  }
  for (const space of namespacesOf(code, "@tauri-apps/api/event")) {
    for (const [name, permissions] of Object.entries(EVENT)) if (code.includes(`${space}.${name}(`)) permissions.forEach((permission) => need(permission, `${space}.${name}()`));
  }
  const windowGetters = [...namesFrom(code, "@tauri-apps/api/window"), ...namesFrom(code, "@tauri-apps/api/webviewWindow")]
    .filter((name) => /^getCurrent(Webview)?Window$/.test(name));
  for (const getter of windowGetters) {
    const handles = [`${getter}\\(\\)`];
    for (const [, alias] of code.matchAll(new RegExp(`(?:const|let)\\s+(\\w+)\\s*=\\s*${getter}\\(\\)`, "g"))) handles.push(`\\b${alias}`);
    for (const handle of handles) {
      for (const [, method] of code.matchAll(new RegExp(`${handle}\\s*\\.\\s*(\\w+)\\s*\\(`, "g"))) {
        if (WINDOW_EVENTS.has(method)) EVENT.listen.forEach((permission) => need(permission, `window.${method}()`));
        else need(`core:window:allow-${kebab(method)}`, `window.${method}()`);
      }
    }
  }
  // Core's own commands through coreApi.ts's `core()` (plugin "eternal").
  if (/import\s*\{[^}]*\bcore\b[^}]*\}\s*from\s*["'][./]*(?:eternal\/)?coreApi["']/.test(code) && called(code, "core")) need("eternal:*", "core() (coreApi.ts)");
  if (namesFrom(code, "@tauri-apps/api/app").has("getVersion") && called(code, "getVersion")) need("core:app:allow-version", "getVersion()");
  for (const [, plugin, command] of code.matchAll(/invoke\s*(?:<[^>()]*>)?\(\s*["'`]plugin:([\w-]+)\|([\w-]+)["'`]/g)) need(`${plugin}:allow-${kebab(command)}`, `invoke(plugin:${plugin}|${command})`);
  for (const [, plugin] of code.matchAll(/invoke\s*(?:<[^>()]*>)?\(\s*`plugin:([\w-]+)\|\$\{/g)) need(`${plugin}:*`, `invoke(plugin:${plugin}|…)`);
  // The plugins' own packages, for the plugins this build registers.
  for (const [pkg, plugin] of [...plugins].map((name) => [name === "libmpv" ? "tauri-plugin-libmpv-api" : `@tauri-apps/plugin-${name}`, name])) {
    if (!code.includes(pkg)) continue;
    for (const name of namesFrom(code, pkg)) if (called(code, name)) need(`${plugin}:allow-${PLUGIN_COMMANDS[`${plugin}:${name}`] ?? kebab(name)}`, `${name}() (${pkg})`);
    for (const space of namespacesOf(code, pkg)) if (new RegExp(`\\b${space}\\.\\w+\\(`).test(code)) need(`${plugin}:*`, `${space}.…() (${pkg})`);
  }
  return needs;
}

/** The plugins registered in lib.rs, by the name their permissions carry (tauri_plugin_clipboard_manager -> clipboard-manager). */
export function registeredPlugins(root) {
  const text = stripComments(read(join(root, "src-tauri/src/lib.rs")));
  const names = new Set([...text.matchAll(/\.plugin\(\s*tauri_plugin_(\w+)::init/g)].map(([, name]) => name.replace(/_/g, "-")));
  if (/\.plugin\(\s*eternal::init\(\)/.test(text)) names.add("eternal");
  return names;
}

// ---------------------------------------------------------------- only the code that is used

/** The end of a declaration starting at `start`: its braces closed, then the statement's end. */
function declarationEnd(text, start) {
  let depth = 0, quote = "", seenBrace = false;
  for (let at = start; at < text.length; at++) {
    const c = text[at];
    if (quote) { if (c === "\\") at++; else if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'" || c === "`") { quote = c; continue; }
    if ("([{".includes(c)) { depth++; if (c === "{") seenBrace = true; }
    else if (")]}".includes(c)) { depth--; if (depth === 0 && c === "}" && seenBrace && /^\s*(?:function|async)\b/.test(text.slice(start).replace(/^export\s+(default\s+)?/, ""))) return at + 1; }
    else if (depth === 0 && c === ";") return at + 1;
    else if (depth === 0 && c === "\n" && /^\n(?:export|import|const|let|var|function|async|class|type|interface|enum|declare)\b/.test(text.slice(at, at + 12))) return at;
  }
  return text.length;
}

/** The top-level declarations of a module, by name (functions, classes, const/let, `export default`). */
function declarations(text) {
  const out = new Map();
  for (const match of text.matchAll(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var)\s+([\w$]+)/gm)) {
    out.set(match[1], text.slice(match.index, declarationEnd(text, match.index)));
  }
  // `const { a, b } = ...` at the top: each name is the whole statement.
  for (const match of text.matchAll(/^(?:export\s+)?(?:const|let)\s*\{([^}]*)\}\s*=/gm)) {
    const body = text.slice(match.index, declarationEnd(text, match.index));
    match[1].split(",").map((name) => name.trim().split(":").pop().trim()).filter(Boolean).forEach((name) => out.set(name, body));
  }
  const fallback = /^export\s+default\s+/m.exec(text);
  if (fallback && !out.has("default")) out.set("default", text.slice(fallback.index, declarationEnd(text, fallback.index)));
  return out;
}

/** The statements of a module that are not declarations or imports: they run as it loads. */
function topLevelRuns(text) {
  const runs = [];
  for (const match of text.matchAll(/^(?!export\b|import\b|const\b|let\b|var\b|function\b|async\s+function\b|class\b|type\b|interface\b|enum\b|declare\b|\s|$|\}|\)|\])(.+)/gm)) runs.push(text.slice(match.index, declarationEnd(text, match.index)));
  return runs.join("\n");
}

/** The parts of a module a window uses: the names asked for, the module's own helpers they reach, and what runs as it
 *  loads. `names` holds "*" for the whole module. Answers the text and, for each module it imports, the names used. */
function slice(file, names) {
  const text = stripComments(read(file));
  const header = text.split("\n").filter((line) => /^\s*import\s/.test(line)).join("\n");
  if (names.has("*")) return { text, wants: wantsOf(file, text, text) };
  const decls = declarations(text);
  const taken = new Set();
  let body = topLevelRuns(text);
  const todo = [...names];
  // Re-exports: `export { a } from "./x"` or `export * from "./x"` pass the request on.
  const forwarded = new Map();
  for (const [, list, spec] of text.matchAll(/export\s*\{([^}]*)\}\s*from\s*["'](\.{1,2}\/[^"']+)["']/g)) {
    const target = resolveModule(file, spec);
    for (const item of list.split(",")) {
      const [inner, outer = inner] = item.trim().split(/\s+as\s+/).map((part) => part.trim());
      if (target && names.has(outer)) (forwarded.get(target) ?? forwarded.set(target, new Set()).get(target)).add(inner);
    }
  }
  for (const [, spec] of text.matchAll(/export\s*\*\s*from\s*["'](\.{1,2}\/[^"']+)["']/g)) {
    const target = resolveModule(file, spec);
    if (target) (forwarded.get(target) ?? forwarded.set(target, new Set()).get(target)).add(...names);
  }
  while (todo.length) {
    const name = todo.pop();
    if (taken.has(name)) continue;
    taken.add(name);
    const part = decls.get(name);
    if (!part) continue;
    body += "\n" + part;
    for (const [other] of decls) if (!taken.has(other) && new RegExp(`(?<![\\w$.])${other.replace(/\$/g, "\\$")}(?![\\w$])`).test(part)) todo.push(other);
  }
  const wants = wantsOf(file, header + "\n" + body, text);
  for (const [target, more] of forwarded) {
    const set = wants.get(target) ?? new Set();
    more.forEach((name) => set.add(name));
    wants.set(target, set);
  }
  return { text: header + "\n" + body, wants };
}

/** For each relative module a piece of code imports, the names the code uses (or "*"). */
function wantsOf(file, code, whole) {
  const wants = new Map();
  const want = (spec, name) => {
    const target = resolveModule(file, spec);
    if (!target) return;
    (wants.get(target) ?? wants.set(target, new Set()).get(target)).add(name);
  };
  const used = (local) => new RegExp(`(?<![\\w$.])${local.replace(/\$/g, "\\$")}(?![\\w$])`).test(code.replace(/^\s*import\s.*$/gm, ""));
  for (const match of whole.matchAll(/^\s*import\s+(?!type\s)([^"';]*?)\s+from\s+["'](\.{1,2}\/[^"']+)["']/gm)) {
    const [, clause, spec] = match;
    const named = /\{([^}]*)\}/.exec(clause)?.[1] ?? "";
    for (const item of named.split(",").map((part) => part.trim()).filter((part) => part && !part.startsWith("type "))) {
      const [inner, local = inner] = item.split(/\s+as\s+/).map((part) => part.trim());
      if (used(local)) want(spec, inner);
    }
    const rest = clause.replace(/\{[^}]*\}/, "").replace(/,/g, " ").trim();
    const space = /\*\s+as\s+([\w$]+)/.exec(rest)?.[1];
    if (space && used(space)) want(spec, "*");
    const fallback = rest.replace(/\*\s+as\s+[\w$]+/, "").trim();
    if (fallback && used(fallback)) want(spec, "default");
  }
  for (const [, spec] of whole.matchAll(/^\s*import\s+["'](\.{1,2}\/[^"']+)["']/gm)) want(spec, "*");
  // import("./x"): the names taken from it where it is used, or all of it.
  for (const match of code.matchAll(/import\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g)) {
    const after = code.slice(match.index + match[0].length, match.index + match[0].length + 160);
    const names = /^\s*\.then\(\s*(?:async\s*)?\(\s*\{([^}]*)\}/.exec(after)?.[1];
    const before = code.slice(Math.max(0, match.index - 120), match.index);
    const awaited = /\{([^}]*)\}\s*=\s*await\s*$/.exec(before)?.[1];
    const list = names ?? awaited;
    if (list) list.split(",").map((name) => name.trim().split(":")[0].trim()).filter(Boolean).forEach((name) => want(match[1], name));
    else want(match[1], "*");
  }
  return wants;
}

/** The code a window runs: each module with only the parts it uses. */
export function windowCode(root, entries, follow) {
  const asked = new Map();
  const done = new Map();
  const todo = [];
  const ask = (file, names) => {
    const set = asked.get(file) ?? new Set();
    let grew = false;
    for (const name of names) if (!set.has(name)) { set.add(name); grew = true; }
    asked.set(file, set);
    if (grew) todo.push(file);
  };
  for (const entry of entries) ask(entry, ["*"]);
  while (todo.length) {
    const file = todo.pop();
    const { text, wants } = slice(file, asked.get(file));
    done.set(file, text);
    for (const [target, names] of wants) if (follow(relative(root, target).replace(/\\/g, "/"))) ask(target, names);
  }
  return done;
}

// ---------------------------------------------------------------- the check

/** Every window on Core's page, what its code needs and what it is allowed: the needs no capability grants. */
export function check(root) {
  const caps = capabilities(root);
  const plugins = registeredPlugins(root);
  plugins.add("eternal");
  const report = [];
  for (const window of pageWindows(root)) {
    const entries = overlayEntries(root, window.overlay);
    const whole = entries.filter((entry) => typeof entry === "string");
    const parts = entries.filter((entry) => typeof entry !== "string");
    const follow = window.label === "main" ? () => true : (file) => !(file in NOT_FOLLOWED);
    const code = windowCode(root, whole, follow);
    // An inline component (overlays.tsx): its own function, and what it uses of the modules overlays.tsx imports.
    for (const { file, part } of parts) {
      const text = importsHeader(stripComments(read(file))) + part;
      code.set(file + " (inline)", text);
      const seeds = wantsOf(file, text, text);
      for (const [target, names] of seeds) {
        if (!follow(relative(root, target).replace(/\\/g, "/"))) continue;
        for (const [more, moreText] of windowCodeFrom(root, target, names, follow)) code.set(more, moreText);
      }
    }
    const needs = [...code].flatMap(([file, text]) => needsOf(text, relative(root, file).replace(/\\/g, "/"), plugins));
    const grants = grantsFor(caps, window.label);
    const missing = needs.filter((need) => !allows(grants, need.permission));
    report.push({ ...window, entries: [...whole.map((file) => relative(root, file)), ...parts.map(({ file }) => relative(root, file) + " (inline)")], files: code.size, needs, missing });
  }
  return report;
}

function windowCodeFrom(root, file, names, follow) {
  const asked = new Map([[file, new Set(names)]]);
  const done = new Map();
  const todo = [file];
  while (todo.length) {
    const next = todo.pop();
    const { text, wants } = slice(next, asked.get(next));
    done.set(next, text);
    for (const [target, more] of wants) {
      if (!follow(relative(root, target).replace(/\\/g, "/"))) continue;
      const set = asked.get(target) ?? new Set();
      const before = set.size;
      more.forEach((name) => set.add(name));
      asked.set(target, set);
      if (set.size > before) todo.push(target);
    }
  }
  return done;
}

/** The import lines of a file, so an inline component's dynamic imports and names resolve. */
function importsHeader(text) {
  return text.split("\n").filter((line) => /^\s*import\s/.test(line)).join("\n") + "\n";
}
