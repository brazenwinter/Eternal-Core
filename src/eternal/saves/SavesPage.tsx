// Core 3.1.0 (board M31Saves, "Every save, and one press to go back"): a game's whole save history, from the TV and the
// handhelds, and every game's save in one list (Settings › Emulation › Saves). Hold A for a second on a save to go back to it:
// the save in use is kept first, and going back never deletes a save (history.rs). B goes back; X has the page's options.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { useHints } from "../../components/Hints";
import { t } from "../../i18n";
import { Layer, useInput, type Action } from "../../input";
import { toast, useStore } from "../../store";
import type { Game } from "../../types";
import { CONFIRM_MS } from "../controls/map";
import { useMeanings } from "../controls/useMeanings";
import { HoldRing, usePressHold } from "../hold";
import { CURVE, SEC } from "../look/motion";
import { CoreStarfield } from "../Starfield";
import { useIsSuspended } from "../resume/api";
import { OptionsSheet, SHEET_ICONS } from "../ui/OptionsSheet";
import { eternalSettings } from "../settings";
import { DeviceIcon, kindOf } from "./handheldArt";
import { duration, entrySub, overviewSub, sizeWords, stateWord, whenFull } from "./savesModel";
import { closeSavePage, goBackTo, loadHistory, loadOverview, nowSeconds, openAllSaves, openHandhelds, openSavesFor, useSaveScreens, type Entry } from "./screens";
import "./saves.css";

export const PAGE_PRIORITY = Layer.overlay + 2;

/** The page frame every save screen shares: black over the starfield, sliding up into place. */
export function SavePage({ label, children }: { label: string; children: ReactNode }) {
  const reduced = useReducedMotion();
  return <motion.div className="core-sv-page" role="dialog" aria-modal="true" aria-label={label}
    initial={reduced ? { opacity: 0 } : { opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0, transition: { duration: reduced ? SEC.base : SEC.move, ease: CURVE.out } }}
    exit={{ opacity: 0, transition: { duration: SEC.base, ease: CURVE.in } }}>
    <CoreStarfield />
    <div className="core-sv-frame">{children}</div>
  </motion.div>;
}

/** The game's cover, or its name on a dark card. */
export function Cover({ game, title, className }: { game?: Game | null; title: string; className?: string }) {
  const art = game?.art?.cover?.[0] ?? game?.art?.squareCover?.[0];
  return <div className={`core-sv-cover${className ? " " + className : ""}`}>{art ? <img src={art} alt="" draggable={false} /> : <span>{title}</span>}</div>;
}

const ICON_SERVER = <svg viewBox="0 0 44 34" fill="none" aria-hidden="true"><path d="M9 6.5C9 4.6 10.1 3.5 12 3.5L32 3.5C33.9 3.5 35 4.6 35 6.5L35 27.5C35 29.4 33.9 30.5 32 30.5L12 30.5C10.1 30.5 9 29.4 9 27.5Z" stroke="currentColor" strokeWidth="2" fill="currentColor" fillOpacity=".14" /><path d="M14 12h16M14 17h16M14 22h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>;
const ICON_KEPT = <svg viewBox="0 0 44 34" fill="none" aria-hidden="true"><path d="M22 3.5 33 8v8.5c0 6.4-4.4 11.1-11 13.5-6.6-2.4-11-7.1-11-13.5V8Z" stroke="currentColor" strokeWidth="2" fill="currentColor" fillOpacity=".14" strokeLinejoin="round" /><path d="m17 17 3.5 3.5L27 14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;

// ---- One game's saves ----

export function GameSavesPage({ game }: { game: Game }) {
  const history = useSaveScreens((state) => state.history[game.id]);
  const loading = useSaveScreens((state) => state.loading === `history:${game.id}`);
  const live = useStore((state) => state.games.find((entry) => entry.id === game.id)) ?? game;
  const suspended = useIsSuspended(game.id);
  const reduced = useReducedMotion(); // M31Motion "Going back to a save": the In use mark drops to the save you chose
  const [focus, setFocus] = useState(0);
  const [options, setOptions] = useState(false);
  const [going, setGoing] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const entries = history?.entries ?? [];
  const focused: Entry | undefined = entries[Math.min(focus, Math.max(0, entries.length - 1))];
  const now = nowSeconds();
  useEffect(() => { list.current?.querySelector(".is-focused")?.scrollIntoView({ block: "nearest" }); }, [focus, entries.length]);

  const hold = usePressHold({
    action: "a", ms: CONFIRM_MS, where: "Saves: go back to a save",
    onTap: () => { if (focused && !focused.inUse) toast(t("Hold A for a second to go back to this save."), "info"); },
    onDone: () => {
      if (!focused || going) return;
      setGoing(true);
      void goBackTo(live, focused, suspended).finally(() => { setGoing(false); setFocus(0); });
    },
  });
  // Core 3.4.0 (code check note): a fresh list arriving (a new save at the top) keeps the highlight on the same save, and a
  // hold under way stops, so A never goes back to a save he didn't pick.
  const focusedKey = useRef<string | undefined>(undefined);
  useEffect(() => {
    const was = focusedKey.current;
    if (!was || focused?.key === was) return;
    hold.cancel();
    const index = entries.findIndex((entry) => entry.key === was);
    if (index >= 0) setFocus(index);
  }, [entries]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { focusedKey.current = focused?.key; }, [focused?.key]);
  const active = !options;
  useInput((action: Action, repeat, phase, origin, key) => {
    if (action === "up" || action === "down") {
      if (phase === "release") return "silent";
      hold.cancel();
      const next = Math.max(0, Math.min(entries.length - 1, focus + (action === "down" ? 1 : -1)));
      if (next === focus) return "edge";
      setFocus(next);
      return;
    }
    if (action === "a") return entries.length ? hold.handle(repeat, phase, origin, key) : "silent";
    return false;
  }, PAGE_PRIORITY, active, hold.holdRepeat);
  useMeanings("item", { back: () => { hold.cancel(); closeSavePage(); }, options: () => { setOptions(true); } }, PAGE_PRIORITY, active);
  useHints([...(entries.length ? [["a", hold.holding ? "Keep holding" : "Hold to go back to this one"] as ["a", string]] : []), ["x", "Options"], ["b", "Back"]], PAGE_PRIORITY, active);

  const inUse = history?.inUse ?? null;
  const played = live.playtimeMinutes > 0 ? live.playtimeMinutes * 60 : inUse?.played ?? 0;
  const handhelds = history?.holders ?? [];
  return <SavePage label={t("{game}: saves", { game: live.name })}>
    <div className="core-sv-crumb">{live.name}</div>
    <h1 className="core-sv-title">{t("Saves")}</h1>
    {history?.notSynced ? <div className="core-sv-empty">
      <h2>{t("These saves stay on this TV")}</h2>
      <p className="core-sv-quiet">{t("{why}. Restore points still keep a copy.", { why: sentenceStart(history.notSynced) })}</p>
    </div> : <div className="core-sv-game">
      <section className="core-sv-panel" aria-label={t("The save in use")}>
        <div className="core-sv-now">
          <Cover game={live} title={live.name} />
          <div>
            {inUse ? <>
              <div className="core-sv-now-label">{t("In use")}</div>
              <div className="core-sv-now-when">{whenFull(inUse.at, now, t)}</div>
              <div className="core-sv-now-from"><DeviceIcon kind={kindOf(inUse.from, inUse.kind)} />{inUse.from}</div>
              {played > 0 && <div className="core-sv-now-played">{t("{time} played", { time: duration(played) })}</div>}
            </> : <>
              <div className="core-sv-now-label core-sv-dim">{loading ? t("Looking…") : t("No save yet")}</div>
              <div className="core-sv-now-played">{loading ? "" : t("Play it once here and its save shows up.")}</div>
            </>}
          </div>
        </div>
        <hr />
        <div className="core-sv-fact">{ICON_SERVER}<div><b>{t("On your server")}</b>
          <small>{history?.problem ? t("Your server isn't answering right now") : history?.onServer ? t("Your server has it, and every one below")
            : history?.syncing ? t("It goes up after you play") : t("Saves follow you is off, so it stays here")}</small></div></div>
        {handhelds.map((holder) => <div key={holder.name} className="core-sv-fact"><DeviceIcon kind={kindOf(holder.name, holder.kind)} />
          <div><b>{holder.kind === "thor" || holder.kind === "portal" ? t("On the {device}", { device: holder.name }) : t("On {device}", { device: holder.name })}</b>
            <small>{holder.current ? t("It has this one") : t("It gets this one the next time you play there")}</small></div></div>)}
        <div className="core-sv-fact">{ICON_KEPT}<div><b>{t("Kept for good")}</b><small>{t("Going back never deletes a save")}</small></div></div>
      </section>
      <section className="core-sv-list" aria-label={t("Earlier saves")}>
        <div className="core-sv-list-head"><h2>{t("Earlier saves")}</h2><span>{entries.length ? t(entries.length === 1 ? "1 kept" : "{n} kept", { n: String(entries.length) }) : ""}</span></div>
        {history?.problem && <p className="core-sv-quiet">{t(history.problem)}</p>}
        {!entries.length && !loading && <p className="core-sv-quiet">{t("Nothing here yet. Each save after you play lands here, from this TV and your handhelds.")}</p>}
        <div className="core-sv-scroll" ref={list} style={{ position: "relative" }}>
          {entries.map((entry, index) => {
            const on = index === focus;
            return <div key={entry.key} className={`core-sv-entry core-sv-focus${on ? " is-focused" : ""}`} role="button" data-ui-click=""
              onClick={() => setFocus(index)} aria-label={`${whenFull(entry.at, now, t)}, ${entry.from}`}>
              <span className="core-sv-entry-icon"><DeviceIcon kind={kindOf(entry.from, entry.kind)} />
                {on && hold.holding && <span className="core-sv-hold"><HoldRing state={hold} /></span>}</span>
              <span className="core-sv-entry-text"><b>{whenFull(entry.at, now, t)}{entry.inUse && <motion.span layoutId={`core-sv-inuse-${game.id}`} className="core-sv-pill"
                transition={{ duration: reduced ? 0 : SEC.move, ease: CURVE.spring }}>{t("In use")}</motion.span>}</b>
                <small>{entrySub(entry, t)}</small></span>
              <span className="core-sv-entry-size">{sizeWords(entry.size)}</span>
            </div>;
          })}
          {focused && hold.holding && !focused.inUse && <motion.div className="core-sv-going" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: SEC.base }}>
            <small>{t("Going back to")}</small><b>{whenFull(focused.at, now, t)}</b>
            <p>{inUse ? t("{when}'s save stays in the list, so you can come back to it.", { when: dayOnly(whenFull(inUse.at, now, t)) }) : t("The save in use stays in the list.")}</p>
          </motion.div>}
        </div>
      </section>
    </div>}
    <OptionsSheet open={options} title={t("Saves")} context={live.name} onClose={() => setOptions(false)} priority={Layer.modal}
      sections={[{ rows: [
        { id: "again", label: t("Look again"), sub: t("Reads your server's list once more"), icon: SHEET_ICONS.refresh, run: () => { void loadHistory(game.id); } },
        { id: "handhelds", label: t("Your handhelds"), sub: t("When each last saved"), icon: SHEET_ICONS.list, run: () => openHandhelds() },
        { id: "all", label: t("Every game's save"), sub: t("The list in Settings › Emulation"), icon: SHEET_ICONS.library, run: () => openAllSaves() },
      ] }]} />
  </SavePage>;
}

/** "Today, 9:12 PM" → "Today" (the note names the day). */
function dayOnly(words: string): string { return words.split(",")[0] ?? words; }
function sentenceStart(text: string): string { return text ? text[0].toUpperCase() + text.slice(1) : text; }

// ---- Every game's save ----

export function AllSavesPage() {
  const rows = useSaveScreens((state) => state.overview);
  const games = useStore((state) => state.games);
  const [focus, setFocus] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const byId = useMemo(() => new Map(games.map((game) => [game.id, game])), [games]);
  const shown = rows ?? [];
  const now = nowSeconds();
  const syncing = eternalSettings().saveSync;
  useEffect(() => { list.current?.querySelector(".is-focused")?.scrollIntoView({ block: "nearest" }); }, [focus]);
  useEffect(() => { const timer = window.setInterval(() => void loadOverview(), 15_000); return () => window.clearInterval(timer); }, []);
  useInput((action: Action, _repeat, phase) => {
    if (phase === "release") return false;
    if (action === "up" || action === "down") {
      const next = Math.max(0, Math.min(shown.length - 1, focus + (action === "down" ? 1 : -1)));
      if (next === focus) return "edge";
      setFocus(next);
      return;
    }
    if (action === "a") {
      const row = shown[focus];
      const game = row && byId.get(row.id);
      if (game) openSavesFor(game);
      else if (row) toast(t("{game} isn't in your library on this TV any more.", { game: row.title }), "info");
      return;
    }
    return false;
  }, PAGE_PRIORITY);
  useMeanings("screen", { back: () => closeSavePage() }, PAGE_PRIORITY);
  useHints([...(shown.length ? [["a", "Open"] as ["a", string]] : []), ["b", "Back"]], PAGE_PRIORITY);
  return <SavePage label={t("Every game's save")}>
    <div className="core-sv-head"><div><div className="core-sv-crumb">{t("Settings  ›  Emulation")}</div><h1 className="core-sv-title">{t("Saves")}</h1></div>
      {shown.length > 0 && <div className="core-sv-count">{t(shown.length === 1 ? "1 game" : "{n} games", { n: String(shown.length) })}</div>}</div>
    {!shown.length ? <div className="core-sv-empty">
      <h2>{syncing ? t("Nothing has travelled yet") : t("Saves follow you is off")}</h2>
      <p className="core-sv-quiet">{syncing ? t("Play a game here or on a handheld, and its save shows up in this list.")
        : t("Turn it on in Settings › Emulation and each game's save goes between this TV and your handhelds. It backs everything up first.")}</p>
    </div> : <div className="core-sv-games" ref={list}>
      {shown.map((row, index) => {
        const game = byId.get(row.id);
        const word = stateWord(row.state, t);
        return <div key={row.id} className={`core-sv-gamerow core-sv-focus${index === focus ? " is-focused" : ""}`} role="button" data-ui-click=""
          onClick={() => { setFocus(index); if (game) openSavesFor(game); }}>
          <Cover game={game} title={row.title} />
          <div><b>{row.title}</b><small><DeviceIcon kind={kindOf(row.from)} />{overviewSub(row, now, t)}</small></div>
          <span className={`core-sv-state core-sv-${word.tone === "ask" ? "ask" : word.tone === "good" ? "good" : word.tone === "busy" ? "busy" : "dim"}`}>{word.label}</span>
        </div>;
      })}
      <p className="core-sv-quiet core-sv-dim">{t("PS2, PS3, Switch, Wii U and Xbox saves stay on this TV for now. Restore points keep them safe.")}</p>
    </div>}
  </SavePage>;
}
