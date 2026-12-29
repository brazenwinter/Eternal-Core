// Core 3.3.0 (board T25Install): one install sheet for every store. Where it goes (each drive with its room, or by how much
// it's too small), how much there is to download, Steam's licence to read when the game has one, and who downloads it. X has
// the rest: the store's app from the start, another folder, the language. Opened by store.ts's installAsk like Aster's own
// dialog, which stays for Aster mode.
//   - Steam: his Steam libraries. Direct downloads or Steam's app, the game goes to the drive he picks.
//   - Epic, GOG, Amazon, Ubisoft (direct): a folder on the drive (src-tauri/src/eternal/install_places.rs). Xbox: Windows' drives.
//   - The licence row is there only when Core can read the whole text (Steam's). Agreeing is his press, never Core's.
//   - The board's "Install next in the queue" isn't here: Core has no queue of its own to put it in yet, so no button for it.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { activityOrigin } from "../../activityFlights";
import { api, isTauri } from "../../api";
import { FolderPicker } from "../../components/FolderPicker";
import { useHints, type Hint } from "../../components/Hints";
import { languageNames } from "../../gameLanguages";
import { errorText, locale, steamLanguage, t } from "../../i18n";
import { Layer, useInput, type Action } from "../../input";
import { gameById, saveSettings, startInstall, toast, useStore } from "../../store";
import type { Game, StoreInstallChoice, StoreInstallOptions } from "../../types";
import { core } from "../coreApi";
import { useMeanings } from "../controls/useMeanings";
import { useStickScrollHandler } from "../controls/useStickScroll";
import { SEC } from "../look/motion";
import { eternalSettings, setEternal } from "../settings";
import { useCoreMarks } from "../shell/marks";
import { OptionsSheet, SHEET_ICONS, SHELL_PASS, sheetSlide, type SheetRow } from "../ui/OptionsSheet";
import { bytesWords, driveLabel, firstPlace, needs, pageOf, placeLine, sizeLine, whoLine, type Place } from "./directRules";
import { directAllows, steamDirectReady } from "./directStores";
import "./direct.css";

const PRIORITY = Layer.modal + 2;
const DRIVE = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="7" width="18" height="10" rx="2.5" /><path d="M7 12h4M16.5 12h.01" /></svg>;
const PAPER = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 3h7l4 4v14H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v4h4M9.5 12h5M9.5 16h5" /></svg>;
const CHECK = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 5 5 9-11" /></svg>;
const CHEVRON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>;

type Loaded = {
  places: Place[];
  options: StoreInstallOptions | null;
  size: number | null;
  download: number | null;
  licences: string[];
  direct: boolean;
};

const appidOf = (game: Game) => game.steamAppId ?? Number(game.sourceId);

async function load(game: Game): Promise<Loaded> {
  if (game.source === "xbox") {
    const volumes = await api.xboxInstallVolumes(game.id);
    return { options: null, size: game.sizeBytes ?? null, download: null, licences: [], direct: false,
      places: volumes.map((volume) => ({ location: volume.id, label: volume.path, freeBytes: volume.freeBytes, isDefault: volume.isDefault })) };
  }
  const places = isTauri ? await core<Place[]>("install_places", { id: game.id }) : [];
  if (game.source === "steam") {
    const [before, licences, direct] = await Promise.all([
      core<{ bytes: number; download?: number | null } | null>("steam_size_before", { appid: appidOf(game) }).catch(() => null),
      core<string[]>("steam_licence_before", { appid: appidOf(game), language: steamLanguage() }).catch(() => []),
      steamDirectReady(game.id),
    ]);
    return { places, options: null, size: before?.bytes ?? game.sizeBytes ?? null, download: before?.download ?? null, licences, direct };
  }
  const options = await api.storeInstallOptions(game.id, locale());
  const drive = (path: string) => path.slice(0, 2).toLowerCase();
  // A download already begun stays where it is; otherwise the suggested folder stands for its own drive.
  const label = places.find((place) => drive(place.location) === drive(options.location))?.label ?? options.location;
  const own: Place = { location: options.location, label, freeBytes: options.freeBytes ?? null, isDefault: true };
  return { options, size: options.sizeBytes ?? null, download: null, licences: [], direct: game.source === "ubisoft" && directAllows("ubisoft", game.id),
    places: options.partialBytes ? [own] : [...places.map((place) => drive(place.location) === drive(own.location) ? own : { ...place, isDefault: false }),
      ...(places.some((place) => drive(place.location) === drive(own.location)) ? [] : [own])] };
}

/** One agreement at a time: the right stick reads, L2 and R2 go to its start and end. */
function Licence({ game, texts, onDone }: { game: Game; texts: string[]; onDone: (agreed: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [focus, setFocus] = useState(1);
  const [at, setAt] = useState({ page: 1, pages: 1 });
  const measure = () => { const el = box.current; if (el) setAt(pageOf(el.scrollTop, el.clientHeight, el.scrollHeight)); };
  useEffect(() => { if (box.current) box.current.scrollTop = 0; measure(); }, [index]);
  const agree = () => { if (index + 1 < texts.length) { setIndex(index + 1); setFocus(1); } else onDone(true); };
  const scroll = useStickScrollHandler(box);
  useInput((action: Action, repeat, phase) => {
    if (phase === "release") return "silent";
    if (action === "left" || action === "right") { const next = action === "right" ? 1 : 0; if (next === focus) return "edge"; setFocus(next); return; }
    if (action === "up" || action === "down") { box.current?.scrollBy({ top: (action === "down" ? .8 : -.8) * box.current.clientHeight, behavior: "smooth" }); return; }
    if (action === "a" && !repeat) { if (focus === 0) agree(); else onDone(false); return; }
    return "silent";
  }, PRIORITY + 2);
  useMeanings("screen", { back: () => onDone(false), scroll,
    listEnds: (side) => { box.current?.scrollTo({ top: side > 0 ? box.current.scrollHeight : 0, behavior: "smooth" }); return "silent"; } }, PRIORITY + 2);
  useHints([["a", "Select"], ["dpad", "Scroll"], [["lt", "rt"], "Start and end"], ["b", "Back"]], PRIORITY + 2);
  return <motion.div className="core-in-reader" role="dialog" aria-modal="true" aria-label={t("License agreement")}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base }}>
    <section>
      <h2>{t("License agreement")}</h2>
      <small>{[game.name, "Steam", texts.length > 1 ? t("{n} of {all}", { n: index + 1, all: texts.length }) : ""].filter(Boolean).join(" · ")}</small>
      <div ref={box} className="core-in-text" onScroll={measure}>{texts[index]}</div>
      <footer>
        {[t("I agree"), t("Not now")].map((label, n) => <span key={label} role="button" data-ui-click="" onClick={() => n === 0 ? agree() : onDone(false)}
          className={`core-dd-button core-sv-focus${n === 0 ? " is-primary" : ""}${focus === n ? " is-focused" : ""}`}>{label}</span>)}
        <em>{t("Page {n} of {all}", { n: at.page, all: at.pages })}</em>
      </footer>
    </section>
  </motion.div>;
}

function Sheet({ game, ask }: { game: Game; ask: { packages?: string[]; anyway: boolean } }) {
  const reduced = !!useReducedMotion();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [extra, setExtra] = useState<Place | null>(null);
  const [picked, setPicked] = useState(0);
  const [focus, setFocus] = useState(0);
  const [agreed, setAgreed] = useState(false);
  const [reading, setReading] = useState<false | "row" | "install">(false);
  const [options, setOptions] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  // Core 3.4.0 (code check N1366): a folder just chosen is still being measured; Install waits for it.
  const [checkingFolder, setCheckingFolder] = useState(false);
  // Core 3.4.0 (code check N1365): a sheet sliding out takes no presses.
  const present = useIsPresent();
  const [language, setLanguage] = useState<string | null>(null);
  const button = useRef<HTMLSpanElement>(null);
  const sent = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const close = () => useStore.setState({ installAsk: null });

  const steam = game.source === "steam";
  const partial = loaded?.options?.partialBytes ?? 0;
  const size = (language ? loaded?.options?.sizeByLanguage?.[language] : undefined) ?? loaded?.size ?? null;
  const need = needs(size, partial, steam || game.source === "xbox");
  const places = useMemo(() => [...(loaded?.places ?? []), ...(extra ? [extra] : [])], [loaded, extra]);
  const lineOf = (place: Place) => placeLine(place.freeBytes, size, need, bytesWords, t);

  useEffect(() => {
    let live = true;
    void load(game).then((found) => {
      if (!live) return;
      const wants = needs(found.size, found.options?.partialBytes ?? 0, steam || game.source === "xbox");
      const at = firstPlace(found.places, steam ? eternalSettings().installSteamLibrary || null : null, (place) => placeLine(place.freeBytes, found.size, wants, bytesWords).fits);
      setLoaded(found);
      setLanguage(found.options?.language ?? found.options?.languages[0] ?? null);
      setPicked(at);
      setFocus(at);
    }, (error) => {
      if (!live) return;
      toast(errorText(error), "warn", "installs", game.id);
      close();
    });
    return () => { live = false; };
  }, [game.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { list.current?.querySelector(".is-focused")?.scrollIntoView({ block: "nearest" }); }, [focus]);

  const licence = (loaded?.licences.length ?? 0) > 0;
  // The rows in order: the drives, the licence, Install.
  const rows = places.length + (licence ? 1 : 0) + 1;
  const installAt = rows - 1;
  const licenceAt = licence ? places.length : -1;
  const place = places[picked];
  const ready = !!loaded && !!place && lineOf(place).fits && !checkingFolder;
  // Core 3.4.0 (code check N1365): this sheet's request is still the open one (B, or another game, closes it).
  const stillAsked = () => useStore.getState().installAsk === ask;

  const send = async (client: boolean, has = agreed) => {
    if (sent.current || !loaded || !place || checkingFolder || !stillAsked()) return;
    if (!client && licence && !has) { setReading("install"); return; }
    sent.current = true;
    const origin = activityOrigin(button.current ?? undefined);
    const choice: StoreInstallChoice = game.source === "xbox" ? { xboxVolumeId: place.location } : { location: place.location, language: language ?? undefined, ...(client ? { client: true } : {}) };
    try {
      if (steam) void setEternal({ installSteamLibrary: place.location });
      else if (game.source !== "xbox" && !(client && game.source === "ubisoft")) {
        await core("install_place_ready", { location: place.location });
        if (!stillAsked()) { sent.current = false; return; }
        const settings = useStore.getState().settings;
        if (settings && settings.aster?.installFolder !== place.location) void saveSettings({ aster: { ...settings.aster, installFolder: place.location } });
      }
      // Core 3.4.0 (code check N0359): the agreement is recorded before the install starts; a failure says so.
      if (licence && has) await core("steam_licence_agree", { appid: appidOf(game) });
      if (!stillAsked()) { sent.current = false; return; }
    } catch (error) {
      sent.current = false;
      toast(errorText(error), "warn", "installs", game.id);
      return;
    }
    close();
    void startInstall(gameById(game.id) ?? game, ask.anyway, ask.packages, choice, origin);
  };

  /** False when the press can't do anything (a drive that's too small, nowhere to install): it answers with the edge sound. */
  const press = (index: number): boolean => {
    setFocus(index);
    if (index === installAt) { if (ready) void send(false); return ready; }
    if (index === licenceAt) { setReading("row"); return true; }
    const { fits } = lineOf(places[index]);
    if (fits) setPicked(index);
    return fits;
  };

  // X: what else this store can do. No row, no X.
  const languages = loaded?.options && !loaded.options.languageLocked ? loaded.options.languages : [];
  const naming = languageNames(languages);
  const more: SheetRow[] = [
    ...(loaded?.direct ? [{ id: "app", label: steam ? t("Ask Steam from the start") : t("Ask Ubisoft Connect from the start"), icon: SHEET_ICONS.library,
      sub: steam ? t("Steam downloads this one out of sight, on the drive you picked") : t("Ubisoft Connect downloads this one, where it keeps its games"),
      disabled: !ready && steam, run: () => void send(true) }] : []),
    ...(loaded?.options && !partial ? [{ id: "folder", label: t("Another folder"), icon: SHEET_ICONS.folder, sub: place?.location, chevron: true, run: () => setBrowsing(true) }] : []),
    ...(languages.length > 1 && language ? [{ id: "language", label: t("Game language"), icon: SHEET_ICONS.subtitles, value: naming(language),
      run: () => { setLanguage(languages[(languages.indexOf(language) + 1) % languages.length]); return "stay" as const; } }] : []),
  ];

  const active = !reading && !options && !browsing && present;
  useInput((action: Action, repeat, phase) => {
    if (phase === "release") return "silent";
    if (action === "up" || action === "down") {
      const next = Math.max(0, Math.min(rows - 1, focus + (action === "down" ? 1 : -1)));
      if (!loaded || next === focus) return "edge";
      setFocus(next);
      return;
    }
    if (action === "a") return repeat || !loaded ? "silent" : press(focus) ? undefined : "edge";
    return SHELL_PASS.has(action) ? false : "silent"; // Orbit, Activities and search open from here too
  }, PRIORITY, active);
  useMeanings("screen", { back: close, ...(more.length ? { options: () => setOptions(true) } : {}) }, PRIORITY, active);
  const hints: Hint[] = [...(loaded ? [["a", "Select"] as Hint] : []), ...(more.length ? [["x", "Options"] as Hint] : []), ["b", "Back"]];
  useHints(hints, PRIORITY, active);

  const row = (index: number, icon: ReactNode, title: string, line: string | null, end: ReactNode, dim = false) =>
    <div key={index} role="button" data-ui-click="" aria-disabled={dim || undefined} onClick={() => press(index)}
      className={`core-in-row core-sv-focus${focus === index && active ? " is-focused" : ""}${dim ? " is-dim" : ""}`}>
      {icon}<div><b>{title}</b>{line && <small>{line}</small>}</div>{end}
    </div>;

  return <motion.div className="core-in-layer" role="dialog" aria-modal="true" aria-label={t("Install {game}", { game: game.name })}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? SEC.fast : SEC.base }}>
    <div className="core-in-scrim" onClick={close} aria-hidden="true" />
    <motion.section className="core-in-sheet" {...sheetSlide(reduced)}>
      <h2>{t("Install {game}", { game: game.name })}</h2>
      <p>{loaded ? sizeLine(loaded.download, size, bytesWords, t) : t("Looking at your drives…")}</p>
      <div className="core-in-list" ref={list}>
        {loaded && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: SEC.base }}>
          <h3>{t("Where")}</h3>
          {places.length ? places.map((entry, index) => {
            const { line, fits } = lineOf(entry);
            return row(index, DRIVE, entry === extra ? entry.location : driveLabel(entry.label), line, index === picked && fits ? CHECK : null, !fits);
          }) : <p className="core-in-none">{t("No drive found to put it on")}</p>}
          {licence && <>
            <h3>{t("Before it starts")}</h3>
            {row(licenceAt, PAPER, t("License agreement"), null, <span className="core-in-end">{agreed ? <>{t("Agreed")}{CHECK}</> : <>{t("Read it")}{CHEVRON}</>}</span>)}
          </>}
        </motion.div>}
      </div>
      <span ref={button} role="button" data-ui-click="" aria-disabled={!ready || undefined} onClick={() => press(installAt)}
        className={`core-dd-button is-primary core-sv-focus${loaded && focus === installAt && active ? " is-focused" : ""}${ready ? "" : " is-dim"}`}>
        {SHEET_ICONS.download}{t("Install")}</span>
      <p className="core-in-who">{loaded ? whoLine(game.source, loaded.direct, t) : "\u00a0"}</p>
    </motion.section>
    <AnimatePresence>{reading && loaded && <Licence key="licence" game={game} texts={loaded.licences} onDone={(yes) => {
      const then = reading;
      setReading(false);
      if (!yes) return;
      setAgreed(true);
      if (then === "install") void send(false, true);
    }} />}</AnimatePresence>
    <OptionsSheet open={options} title={t("Install options")} context={game.name} sections={[{ rows: more }]} onClose={() => setOptions(false)} priority={PRIORITY + 2} />
    {browsing && <FolderPicker cancelDirect priority={PRIORITY + 2} title={t("Choose install location")} initial={place?.location}
      footerNote={t("{store} games go in a folder of their own inside the one you choose.", { store: storeName(game) })} onDone={(path) => {
        setBrowsing(false);
        if (!path) return;
        setCheckingFolder(true);
        void api.installLocationSpace(path).catch(() => null).then((free) => {
          setExtra({ location: path, label: path, freeBytes: free, isDefault: false });
          setPicked(loaded?.places.length ?? 0);
          setFocus(loaded?.places.length ?? 0);
        }).finally(() => setCheckingFolder(false));
      }} />}
  </motion.div>;
}

const storeName = (game: Game) => ({ epic: "Epic Games", gog: "GOG", amazon: "Amazon Games", ubisoft: "Ubisoft" } as Record<string, string>)[game.source] ?? "Core";

/** Mounted once (CoreViews): the sheet for the game Install was pressed on, over its page. */
export function InstallSheet() {
  const marks = useCoreMarks();
  const ask = useStore((state) => (state.installAsk && state.installAsk.id === state.detailsId ? state.installAsk : null));
  const game = useStore((state) => (ask ? state.games.find((entry) => entry.id === ask.id) : undefined)) ?? (ask ? gameById(ask.id) : undefined);
  return <AnimatePresence>{marks && ask && game && <Sheet key={ask.id} game={game} ask={ask} />}</AnimatePresence>;
}
