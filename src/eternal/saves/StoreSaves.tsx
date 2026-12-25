// Core 3.3.0 (board T25CloudSave): a store game's save on this PC and the one in the cloud are different. Core shows both side
// by side; the newest is in focus, Core never picks, and B leaves both alone and doesn't start the game. The one not picked
// is copied first (cloud_saves.rs, save_conflict.rs) and can be brought back in Options › Saves (StoreSavesPage below).
// Aster's own chooser (components/SaveConflict.tsx) stays for Aster mode. Emulated games have their own question and page
// (SaveQuestion.tsx, SavesPage.tsx): RomM's sync never touches a store game's saves, and this never touches a ROM's.
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { create } from "zustand";
import { SaveConflictChooser, type SaveCopy, type SaveSide } from "../../components/SaveConflict";
import { useHints } from "../../components/Hints";
import { errorText, t } from "../../i18n";
import { Layer, useInput, type Action } from "../../input";
import { notify } from "../../notifications";
import { toast, useStore } from "../../store";
import type { Game } from "../../types";
import { CONFIRM_MS } from "../controls/map";
import { useMeanings } from "../controls/useMeanings";
import { core } from "../coreApi";
import { HoldRing, usePressHold } from "../hold";
import { CURVE, SEC } from "../look/motion";
import { useCoreMarks } from "../shell/marks";
import { SHELL_PASS } from "../ui/OptionsSheet";
import { newestBy, sizeWords, whenFull } from "./savesModel";
import { nowSeconds } from "./screens";
import { backupTitle, cardWords, firstFocus, keepLine, type Backup } from "./storeSaveRules";
import "./saves.css";
import "./store-saves.css";

const PC = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg>;
const CLOUD = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96 6 6 0 0 1 11.5 1.2A3.9 3.9 0 0 1 17.5 18.5z" /></svg>;
const COPIES = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></svg>;
const CHECK = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 5 5 9-11" /></svg>;

type Asked = { name: string; local: SaveCopy; cloud: SaveCopy; priority: number; busy?: string; error?: string; note?: (keep: SaveSide) => string | undefined;
  /** Whether the save written over can be copied first when this side is kept, and whether that copy is whole. */
  kept: (keep: SaveSide) => boolean; whole?: boolean;
  onConfirm: (keep: SaveSide) => void; onCancel: () => void };

/** Core's sheet, or Aster's own chooser in Aster mode. */
export function SaveChooser({ kept, whole = true, ...asked }: Asked) {
  return useCoreMarks() ? <CoreChooser kept={kept} whole={whole} {...asked} /> : <SaveConflictChooser {...asked} />;
}

const SIDES: SaveSide[] = ["local", "cloud"];

function CoreChooser({ name, local, cloud, priority, busy, error, kept, whole = true, onConfirm, onCancel }: Asked) {
  const [moved, setMoved] = useState<SaveSide | null>(null);
  const focus = moved ?? firstFocus(local, cloud); // the newest, also when its date comes a moment later
  const now = nowSeconds();
  const reduced = useReducedMotion();
  const words = { when: (at: number) => whenFull(at, now, t), size: sizeWords, by: (a: number, b: number) => newestBy(a, b, t) };
  const safe = kept(focus);
  const hold = usePressHold({ action: "a", ms: CONFIRM_MS, where: "Two saves: keep one without a copy of the other",
    onTap: () => {}, onDone: () => onConfirm(focus) });
  useInput((action: Action, repeat, phase, origin, key) => {
    if (busy) return "silent";
    if (action === "a" && !safe) return hold.handle(repeat, phase, origin, key);
    if (phase === "release" || (repeat && (action === "a" || action === "b"))) return "silent";
    if (action === "left" || action === "right") {
      const next: SaveSide = action === "right" ? "cloud" : "local";
      hold.cancel();
      if (next === focus) return "edge";
      setMoved(next);
      return;
    }
    if (action === "a") { onConfirm(focus); return; }
    if (action === "b") { hold.cancel(); onCancel(); return; }
    return "silent";
  }, priority + 1, true, hold.holdRepeat);
  useHints(busy ? [] : [["a", safe ? "Keep this one" : hold.holding ? "Keep holding" : "Hold to keep this one"], ["b", "Don't start yet"]], priority + 1);
  return <motion.div className="core-ss-layer" role="dialog" aria-modal="true" aria-busy={!!busy} aria-label={t("Which save do you want to keep?")}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base }}>
    <h1>{t("Which save do you want to keep?")}</h1>
    <p>{t("{game}'s save on this PC and the one in the cloud are different.", { game: name || t("This game") })}</p>
    <div className={`core-ss-cards${busy ? " is-busy" : ""}`}>
      {SIDES.map((side, index) => {
        const card = cardWords(side, local, cloud, words, t);
        const focused = focus === side && !busy;
        return <motion.section key={side} className={`core-ss-card core-sv-focus${focused ? " is-focused" : ""}`} role="button" data-ui-click=""
          initial={reduced ? { opacity: 0 } : { opacity: 0, x: index ? 60 : -60 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: SEC.move, ease: CURVE.out }}
          onClick={() => { if (busy) return; setMoved(side); if (kept(side) && focus === side) onConfirm(side); }}>
          <header>{side === "local" ? PC : CLOUD}<div><b>{card.title}</b><small>{card.sub}</small></div></header>
          <strong>{card.when}</strong>
          <em className={card.newest ? "is-newest" : undefined}>{card.by || "\u00a0"}</em>
          <dl><div><dt>{t("Size")}</dt><dd>{card.size}</dd></div><div><dt>{t("Saved from")}</dt><dd>{card.from}</dd></div></dl>
          <span className="core-ss-keep">{t("Keep this one")}{focused && !safe && <i className="core-sv-hold"><HoldRing state={hold} /></i>}</span>
        </motion.section>;
      })}
    </div>
    <div className={`core-ss-line${busy || (safe && !error) ? "" : " is-warning"}`} role={error ? "alert" : "status"}>{COPIES}<span>{busy ?? error ?? keepLine(safe, whole, focus, t)}</span></div>
  </motion.div>;
}

// ---- Options › Saves ----

const usePage = create<{ game: Game | null }>(() => ({ game: null }));
export function openStoreSaves(game: Game) { useStore.setState({ gameMenu: null }); usePage.setState({ game }); }
const closePage = () => usePage.setState({ game: null });

type Saves = { inUse: { at: number | null; bytes: number } | null; copies: Backup[] };

function Page({ game }: { game: Game }) {
  const [saves, setSaves] = useState<Saves | null>(null);
  const [focus, setFocus] = useState(0);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const priority = Layer.modal + 2;
  const now = nowSeconds();
  const read = () => core<Saves>("store_saves", { id: game.id }).then(setSaves, (error) => { toast(errorText(error), "warn"); closePage(); });
  useEffect(() => { void read(); }, [game.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { list.current?.querySelector(".is-focused")?.scrollIntoView({ block: "nearest" }); }, [focus]);
  const copies = saves?.copies ?? [];
  const bringBack = (index: number) => {
    const copy = copies[index];
    if (!copy || busy) return;
    setFocus(index);
    setBusy(true);
    void core("store_saves_bring_back", { id: game.id, key: copy.key }).then(async () => {
      notify(t("That save is back. The one it replaced is in this list."), "good", "system", false, { brand: "saves", gameId: game.id });
      setFocus(0);
      await read();
    }, (error) => notify(errorText(error), "warn", "system", false, { brand: "saves", gameId: game.id })).finally(() => setBusy(false));
  };
  useInput((action: Action, repeat, phase) => {
    if (phase === "release") return "silent";
    if (action === "up" || action === "down") {
      const next = Math.max(0, Math.min(copies.length - 1, focus + (action === "down" ? 1 : -1)));
      if (next === focus || !copies.length) return "edge";
      setFocus(next);
      return;
    }
    if (action === "a") { if (!copies.length) return "edge"; if (!repeat) bringBack(focus); return; }
    return SHELL_PASS.has(action) ? false : "silent";
  }, priority);
  useMeanings("screen", { back: closePage }, priority);
  useHints([...(copies.length && !busy ? [["a", "Bring back"] as ["a", string]] : []), ["b", "Back"]], priority);
  const line = (at: number | null, bytes: number, where?: string) => [at ? whenFull(at, now, t) : t("Unknown"), where, sizeWords(bytes)].filter(Boolean).join(" · ");
  return <motion.div className="core-sv-scrim" role="dialog" aria-modal="true" aria-label={t("{game}: saves", { game: game.name })}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base }}>
    <section className="core-sv-dialog core-ss-page" aria-busy={busy}>
      <h2>{t("Saves")} <small>{game.name}</small></h2>
      {saves && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: SEC.base }}>
        {saves.inUse && <div className="core-ss-row is-now">{CHECK}<div><b>{t("In use")}</b><small>{line(saves.inUse.at, saves.inUse.bytes, t("this PC"))}</small></div></div>}
        <div ref={list} className="core-ss-list">{copies.map((copy, index) => <div key={copy.key} role="button" data-ui-click="" onClick={() => bringBack(index)}
          className={`core-ss-row core-sv-focus${focus === index ? " is-focused" : ""}`}>
          {copy.side === "cloud" ? CLOUD : PC}<div><b>{backupTitle(copy, t)}</b><small>{line(copy.at, copy.bytes)}</small></div>
          <span>{busy && focus === index ? t("Bringing it back…") : t("Bring back")}</span></div>)}</div>
        <p>{copies.length ? t("Bringing one back first keeps a copy of the save it replaces. Core keeps the last 5.")
          : t("No backups yet. When one of this game's saves is replaced, Core keeps the old one here.")}</p>
      </motion.div>}
    </section>
  </motion.div>;
}

/** Mounted once (CoreViews). */
export function StoreSavesPage() {
  const game = usePage((state) => state.game);
  return <AnimatePresence>{game && <Page key={game.id} game={game} />}</AnimatePresence>;
}
