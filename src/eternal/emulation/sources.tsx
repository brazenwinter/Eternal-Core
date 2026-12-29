// Core 1.4.0, My sources (board T14Sources, signed off 20 Dec): places Vonn adds himself, in Settings › Emulation:
// his RomM server (set up above it), a folder on this PC or his network, or a web address he types (a plain list
// of files). Nothing is built in or suggested; the list starts empty. Search gets a "From your sources" group;
// A on a file opens its card: Download fetches it, checks it, unpacks it if it's zipped and puts it in the game
// folder Core already scans for its console, then (switch) sends it on to RomM. It runs in the background like
// the texture downloads, with its row in Activities. The work itself is src-tauri/src/eternal/sources.rs.
import { AnimatePresence } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { activityProgress, trackActivityTransfer } from "../../activityTransfers";
import { isTauri } from "../../api";
import { emulationConsoleName } from "../../components/EmulationConsoleMark";
import { useHints } from "../../components/Hints";
import type { PanelRow } from "../../components/PanelList";
import { SettingsPopup } from "../../components/SettingsPopup";
import { TextPrompt } from "../../components/TextPrompt";
import { errorText, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { toast, useStore } from "../../store";
import { core, rommSignedIn, useCoreSecrets } from "../coreApi";
import { missingLine, scanConsoleQuietly } from "../romm/rommLibrary";
import { eternalSettings, setEternal } from "../settings";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

export type Source = { id: string; kind: "folder" | "web"; name: string; address: string };
export type SourceEntry = { source: string; sourceName: string; kind: "folder" | "web"; name: string; path: string; size: number | null; console: string | null };
type Missing = { kind: "emulator" | "format" | "folder"; emulator: string; name: string | null; extension: string; console: string };
type Job = { id: string; name: string; console: string; sourceName: string;
  state: "queued" | "downloading" | "checking" | "unpacking" | "placing" | "sending" | "done" | "error" | "canceled";
  received: number; total: number | null; error: string | null; file: string | null; romm: "sent" | "failed" | null };

export const useSources = create<{ list: Source[]; loaded: boolean; open: string | null; jobs: Record<string, Job>; hits: SourceEntry[] }>(
  () => ({ list: [], loaded: false, open: null, jobs: {}, hits: [] }));

export async function refreshSources() {
  if (!isTauri) return;
  try { useSources.setState({ list: await core<Source[]>("sources_list"), loaded: true }); } catch { /* not in the app */ }
}

function log(message: string) {
  void import("../../api").then(({ api }) => api.log("info", `[core] sources ${message}`));
}

const rommReady = () => !!eternalSettings().rommUrl && rommSignedIn(useCoreSecrets.getState().set); // 3.1.0: or paired by code

export function megabytes(bytes: number) {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

const isNetwork = (address: string) => address.startsWith("\\\\");

// ——— Icons (the board's folder, globe, plus and RomM marks) ———

const svg = (children: ReactNode) => <svg className="core-source-icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
  strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
const FOLDER = svg(<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />);
const GLOBE = svg(<><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.7 2.7 2.7 15.3 0 18M12 3c-2.7 2.7-2.7 15.3 0 18" /></>);
const PLUS = svg(<path d="M12 5v14M5 12h14" />);
const ROMM = svg(<><rect x="3" y="5" width="18" height="14" rx="3" /><circle cx="9" cy="12" r="2" fill="#E0314A" stroke="none" /><path d="M14 10h4M14 14h3" /></>);
const SHIELD = svg(<><path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z" /><path d="m9 12 2 2 4-4" /></>);
const UPLOAD = svg(<path d="M12 20V9M7 14l5-5 5 5M5 4h14" />);
const iconOf = (source: Pick<Source, "kind">) => source.kind === "web" ? GLOBE : FOLDER;

// ——— Settings › Emulation › My sources ———

type Row = { kind: "button" | "toggle" | "group"; id?: string; label: string; detail?: string; value?: unknown; leading?: ReactNode;
  run?: () => void; set?: (value: boolean) => void };

export function sourceRows(setFlow: (flow: string) => void): Row[] {
  const { list } = useSources.getState();
  const prefs = eternalSettings();
  const rows: Row[] = [{ kind: "group", label: t("My sources") }];
  if (prefs.rommUrl) {
    let host = prefs.rommUrl;
    try { host = new URL(prefs.rommUrl).hostname; } catch { /* as typed */ }
    rows.push({ kind: "button", id: "core-sources-romm", label: host, leading: ROMM, detail: t("Your RomM server · set up above"),
      value: rommReady() ? t("Connected") : undefined, run: () => {} });
  }
  for (const source of list) {
    rows.push({ kind: "button", id: "core-source-" + source.id, label: source.name, leading: iconOf(source),
      detail: source.kind === "web" ? t("Web address you typed · plain file list")
        : `${t(isNetwork(source.address) ? "Folder on your network" : "Folder on this PC")} · ${source.address}`,
      run: () => { useSources.setState({ open: source.id }); setFlow("core:emulation:source"); } });
  }
  rows.push({ kind: "button", id: "core-sources-add", label: t("Add source"), leading: PLUS,
    detail: t("A folder on this PC or your network, or a web address"), run: () => setFlow("core:emulation:add") });
  if (rommReady()) rows.push({ kind: "toggle", id: "core-sources-romm-send", label: t("Also send to RomM"), leading: UPLOAD,
    detail: t("A game you get from your sources goes up to your RomM server too, once it's placed"),
    value: prefs.sourcesToRomm, set: (sourcesToRomm) => void setEternal({ sourcesToRomm }) });
  rows.push({ kind: "button", id: "core-sources-note", label: t("Only the addresses you add"), leading: SHIELD,
    detail: t("Core has no download sites built in and suggests none. It fetches only from the addresses you add here, never signs in to them, and you're responsible for having the rights to what you download."),
    run: () => {} });
  return rows;
}

// ——— Add a source, and a source's own page ———

type Test = { state: "idle" | "testing" | "ok" | "failed"; text: string };

async function runTest(address: string): Promise<Test> {
  try {
    const found = await core<{ files: number; consoles: number }>("sources_test", { address });
    if (!found.files) return { state: "failed", text: t("Reached it, but there are no game files Core knows there") };
    return { state: "ok", text: found.files === 1 ? t("Reached it · 1 file · no sign-in needed") : t("Reached it · {n} files · no sign-in needed", { n: found.files }) };
  } catch (error) {
    return { state: "failed", text: errorText(error) };
  }
}

function AddSource({ onClose }: { onClose: () => void }) {
  const [address, setAddress] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState<"address" | "name" | null>("address");
  const [test, setTest] = useState<Test>({ state: "idle", text: "" });
  const generation = useRef(0);
  const check = (value: string) => {
    const mine = ++generation.current;
    setTest({ state: "testing", text: t("Testing…") });
    void runTest(value).then((result) => { if (generation.current === mine) setTest(result); });
  };
  const save = async () => {
    if (!address || test.state !== "ok") return;
    try {
      await core<Source>("sources_add", { name, address });
      await refreshSources();
      log("added a source");
      toast(t("Added. Search looks there too now."), "good");
      onClose();
    } catch (error) { toast(errorText(error), "warn"); }
  };
  if (prompt) return <TextPrompt title={prompt === "address" ? t("Add source") : t("Name this source")}
    hint={prompt === "address" ? t("A web address (http://…) that shows a plain list of files, or a folder, like \\\\shelf\\games or D:\\ROMs")
      : t("Leave it empty to use the folder's or the server's own name")}
    initial={prompt === "address" ? address ?? "" : name} onDone={(value) => {
      if (prompt === "name") { setName((value ?? name).trim().slice(0, 40)); setPrompt(null); return; }
      if (value === null || !value.trim()) { if (!address) onClose(); else setPrompt(null); return; }
      setAddress(value.trim());
      setPrompt(null);
      check(value.trim());
    }} />;
  const rows: PanelRow[] = [
    { id: "address", label: t("Address"), detail: address ?? "", leading: address && address.toLowerCase().startsWith("http") ? GLOBE : FOLDER,
      run: () => setPrompt("address") },
    { id: "test", label: t("Test"), detail: test.text || t("Checks Core can read it before you save"), run: () => address && check(address) },
    { id: "name", label: t("Name"), value: name || t("Its own name"), run: () => setPrompt("name") },
    { id: "save", label: t("Save"), disabled: test.state !== "ok", detail: test.state === "ok" ? undefined : t("Test it first"), run: () => void save() },
  ];
  return <SettingsPopup label={t("Add source")} heading={t("Add source")} rows={rows} initialId={test.state === "ok" ? "save" : "test"}
    intro={t("Core only fetches from addresses you add, and you're responsible for having the rights to what you download.")} onClose={onClose} />;
}

function SourcePage({ onClose }: { onClose: () => void }) {
  const source = useSources((state) => state.list.find((entry) => entry.id === state.open));
  const [test, setTest] = useState<Test>({ state: "idle", text: "" });
  if (!source) return null;
  const rows: PanelRow[] = [
    { id: "address", label: source.kind === "web" ? t("Web address") : t("Folder"), detail: source.address, leading: iconOf(source), readOnly: true },
    { id: "test", label: t("Test again"), detail: test.text || undefined, run: () => {
      setTest({ state: "testing", text: t("Testing…") });
      void runTest(source.address).then(setTest);
    } },
    { id: "remove", label: t("Remove from My sources"), detail: t("Only from this list: nothing is deleted anywhere"), run: () => {
      void core("sources_remove", { id: source.id }).then(refreshSources).then(() => { toast(t("Removed from My sources"), "good"); onClose(); });
    } },
  ];
  return <SettingsPopup label={source.name} heading={source.name} rows={rows} initialId="test" onClose={onClose} />;
}

export function CoreSourceFlow({ flow, onClose }: { flow: string; onClose: () => void }) {
  return <>
    {flow === "core:emulation:add" && <AddSource onClose={onClose} />}
    <AnimatePresence>{flow === "core:emulation:source" && <SourcePage key="source" onClose={onClose} />}</AnimatePresence>
  </>;
}

// ——— Search: the "From your sources" group ———

/** How many of his sources' files match the search: the group below the library's results. */
export const sourceHitCount = () => useSources.getState().hits.length;

const consoleLabel = (id: string | null) => id ? t(emulationConsoleName(id)) : t("Console unknown");

/** Asks his sources for the words once typing pauses; the files that match land in useSources().hits. Used by
 *  both searches (Aster's and Core's own). Returns whether he has any sources at all. */
export function useSourceSearch(query: string, open: boolean) {
  const any = useSources((state) => state.list.length > 0);
  useEffect(() => { if (open) void refreshSources(); }, [open]);
  useEffect(() => {
    const text = query.trim();
    if (!open || !any || text.length < 2) { useSources.setState({ hits: [] }); return; }
    let live = true;
    const timer = window.setTimeout(() => {
      void core<SourceEntry[]>("sources_search", { query: text }).then((found) => { if (live) useSources.setState({ hits: found }); }).catch(() => {});
    }, 400);
    return () => { live = false; window.clearTimeout(timer); };
  }, [query, open, any]);
  return any;
}

/** The line under a file's name in either search: its console and the source it's on. */
export const sourceHitDetail = (hit: SourceEntry) => `${consoleLabel(hit.console)} · ${hit.sourceName}`;
export const sourceHitIcon = (hit: Pick<SourceEntry, "kind">) => hit.kind === "web" ? GLOBE : FOLDER;

export function CoreSourceResults({ query, open, active, onUp, onKeys }: {
  query: string; open: boolean; active: boolean; onUp: () => void; onKeys: () => void;
}) {
  const hits = useSources((state) => state.hits);
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<SourceEntry | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useSourceSearch(query, open);
  useEffect(() => { setIndex(0); }, [hits]);
  useEffect(() => { if (active && !hits.length) onKeys(); }, [active, hits.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const i = Math.min(index, Math.max(0, hits.length - 1));
  useEffect(() => { list.current?.children[i]?.scrollIntoView({ block: "nearest" }); }, [i]);
  useInput((action) => {
    if (action === "up") { if (i === 0) return onUp(); return setIndex(i - 1); }
    if (action === "down") { if (i >= hits.length - 1) return onKeys(); return setIndex(i + 1); }
    if (action === "a" && hits[i]) return setPicked(hits[i]);
    if (action === "b") return onKeys();
    if (action === "left" || action === "right") return "edge";
    return false;
  }, Layer.overlay + 1, active && !picked);
  useHints([["a", "Download"], ["b", "Close"]], Layer.overlay + 1, active && !picked);
  if (!hits.length) return null;
  return <section className="core-source-results" aria-label={t("Sources")}>
    <div className="core-source-results-head"><span>{t("Sources")}</span>
      <small>{hits.length === 1 ? t("1 file") : t("{n} files", { n: hits.length })}</small></div>
    <div className="core-source-results-list" ref={list} role="listbox">
      {hits.map((hit, n) => <button type="button" key={hit.source + hit.path} role="option" aria-selected={active && n === i}
        className={`core-source-hit${active && n === i ? " is-focused" : ""}`} onClick={() => { setIndex(n); setPicked(hit); }}>
        <span className="core-source-hit-icon">{hit.kind === "web" ? GLOBE : FOLDER}</span>
        <span className="core-source-hit-text"><strong>{hit.name}</strong><small>{sourceHitDetail(hit)}</small></span>
        {hit.size != null && <span className="core-source-hit-size">{megabytes(hit.size)}</span>}
      </button>)}
    </div>
    <AnimatePresence>{picked && <SourceDownloadCard key={picked.source + picked.path} entry={picked} onClose={() => setPicked(null)} />}</AnimatePresence>
  </section>;
}

// ——— The download card and the background job ———

const STEPS: [Job["state"][], string, string][] = [
  [["queued", "downloading"], "Download", "From your source"],
  [["checking"], "Check", "Its size matches the source; archives check every file"],
  [["unpacking"], "Unpack if needed", ".zip and .7z open; anything else stays as it is"],
  [["placing", "sending", "done"], "Place", "In the folder Core scans for this console"],
];

function stepLine(job: Job | undefined) {
  if (!job) return "";
  if (job.state === "queued") return t("Waiting for the download before it");
  if (job.state === "downloading") return job.total ? `${megabytes(job.received)} ${t("of")} ${megabytes(job.total)}` : megabytes(job.received);
  if (job.state === "checking") return t("Checking it");
  if (job.state === "unpacking") return t("Unpacking it");
  if (job.state === "placing") return t("Putting it in place");
  if (job.state === "sending") return t("Sending it to RomM");
  if (job.state === "done") return t("In place");
  if (job.state === "error") return job.error ?? t("It stopped");
  return t("Canceled");
}

export function SourceDownloadCard({ entry, onClose }: { entry: SourceEntry; onClose: () => void }) {
  const [id, setId] = useState<string | null>(null);
  const job = useSources((state) => id ? state.jobs[id] : undefined);
  const [romm, setRomm] = useState(() => rommReady() && eternalSettings().sourcesToRomm);
  const start = async () => {
    const answer = await startSourceDownload(entry, romm).catch((error) => { toast(errorText(error), "warn"); return null; });
    if (answer) setId(answer);
  };
  const percent = job?.total ? Math.floor(Math.min(100, job.received * 100 / job.total)) : undefined;
  const at = job ? STEPS.findIndex(([states]) => states.includes(job.state)) : -1;
  const rows: PanelRow[] = !id ? [
    ...(rommReady() ? [{ id: "romm", label: t("Also send to RomM"), detail: t("Uploads it to your RomM server once it's placed"), leading: UPLOAD,
      checked: romm, value: <span aria-hidden="true" className={`switch${romm ? " on" : ""}`}><span /></span>, run: () => setRomm(!romm) } satisfies PanelRow] : []),
    { id: "download", label: entry.size != null ? `${t("Download")} · ${megabytes(entry.size)}` : t("Download"),
      detail: t("Checks it, unpacks it if it's zipped and puts it where Core scans {console} games", { console: consoleLabel(entry.console) }),
      run: () => void start() },
  ] : [
    ...STEPS.map(([, label, detail], n): PanelRow => ({ id: "step" + n, label: t(label), readOnly: true,
      detail: n === at ? stepLine(job) : t(detail), value: job?.state === "error" && n === at ? t("Stopped")
        : n < at || job?.state === "done" ? t("Done") : n === at ? (n === 0 && percent != null ? `${percent}%` : t("Now")) : undefined,
      meter: n === 0 && at === 0 && percent != null ? percent : undefined })),
    ...(job && !["done", "error", "canceled"].includes(job.state) ? [
      { id: "background", label: t("Continue in background"), detail: t("Activities keeps its bar"), run: onClose },
      { id: "cancel", label: t("Cancel"), run: () => void core("sources_cancel", { id }).catch(quiet("sources", "a download from My sources wasn't cancelled")) },
    ] : []), // Aster draws no Close control: B closes the finished download, as everywhere else
  ];
  return <SettingsPopup label={entry.name} heading={entry.name} rows={rows} listKey={id ? "job" : "start"}
    initialId={id ? "background" : "download"} onClose={onClose}
    intro={`${t("From {source}", { source: entry.sourceName })} · ${consoleLabel(entry.console)}`} />;
}

const tracked = new Map<string, ReturnType<typeof trackActivityTransfer>>();
let polling = false;

/** Starts one file's download: its job id, or null when the console's emulator isn't ready (said in a toast). */
export async function startSourceDownload(entry: SourceEntry, romm: boolean): Promise<string | null> {
  const answer = await core<{ id: string; missing: Missing | null }>("sources_fetch",
    { source: entry.source, path: entry.path, romm: romm && rommReady() ? eternalSettings().rommUrl : null });
  if (answer.missing) { toast(missingLine(answer.missing), "warn"); return null; }
  log(`${answer.id}: started (${entry.console ?? "?"})`);
  settled.delete(answer.id); // a second try of the same file settles again
  if (!tracked.has(answer.id)) tracked.set(answer.id, trackActivityTransfer({
    id: `core:sources:${answer.id}`, kind: "install", state: "queued", title: entry.name, icon: "install-start",
    secondary: t("Waiting to download…"), open: () => useStore.setState({ overlay: null }),
    action: { kind: "cancel", run: () => void core("sources_cancel", { id: answer.id }).catch(quiet("sources", "a download from My sources wasn't cancelled")) },
  }));
  pollJobs();
  return answer.id;
}

function pollJobs() {
  if (polling) return;
  polling = true;
  const tick = async () => {
    const list = await core<Job[]>("sources_jobs").catch(() => null);
    if (!list) { polling = false; return; }
    useSources.setState({ jobs: Object.fromEntries(list.map((job) => [job.id, job])) });
    const finished = list.filter((job) => ["done", "error", "canceled"].includes(job.state));
    for (const job of list) {
      if (finished.includes(job)) continue;
      tracked.get(job.id)?.update({ state: job.state === "queued" ? "queued" : job.state === "downloading" ? "running" : "processing",
        secondary: stepLine(job), progress: job.state === "downloading" ? activityProgress(job.received, job.total, "bytes") : undefined });
    }
    for (const job of finished) void settle(job);
    if (list.some((job) => !["done", "error", "canceled"].includes(job.state))) window.setTimeout(() => void tick(), 1000);
    else polling = false;
  };
  void tick();
}

const settled = new Set<string>();
async function settle(job: Job) {
  if (settled.has(job.id)) return;
  settled.add(job.id);
  const row = tracked.get(job.id);
  // 3.4.0 (code check 49): only this job leaves Rust's list, once it's handled; another that finished meanwhile stays
  // until its own turn here.
  const done = () => {
    row?.finish(); tracked.delete(job.id); window.setTimeout(() => settled.delete(job.id), 5000);
    void core("sources_clear_finished", { id: job.id }).catch(quiet("sources", "a finished download from My sources wasn't cleared"));
  };
  if (job.state === "canceled") { done(); return; }
  if (job.state === "error") { done(); return toast(job.error ?? t("Couldn't get {name}", { name: job.name }), "warn"); }
  row?.update({ state: "processing", secondary: t("Adding to your library…") });
  const added = await scanConsoleQuietly(job.console).catch(() => 0);
  done();
  log(`${job.id}: placed, ${added} added by the scan${job.romm ? `, RomM ${job.romm}` : ""}`);
  if (job.romm === "failed") toast(t("{name} is in your library, but RomM didn't take it", { name: job.name }), "warn");
  else toast(added ? t("{name} is ready to play", { name: job.name }) : t("{name} is in place. If it doesn't show, check Settings › Emulation", { name: job.name }), added ? "good" : "warn");
}

/** At start: the list for Settings and search, and any download still going (a restart of the window). */
export function watchSources() {
  if (!isTauri) return;
  window.setTimeout(() => {
    void refreshSources();
    // N0377: finished jobs left from before a restart of the window are settled too.
    void core<Job[]>("sources_jobs").then((list) => { if (list.length) pollJobs(); }).catch(() => {});
  }, 4000);
}
