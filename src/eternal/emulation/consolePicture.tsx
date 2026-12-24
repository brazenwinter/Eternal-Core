// Core 3.1.0 (board M31Graphics, "a picture made for each console"): the console's own Picture page, from its options sheet.
// He chooses by looking: Sharp, Tube TV or Handheld screen, drawn on his own game (the console's last played picture, with
// a light stand-in of each look: the real shaders run only in the emulator), then 4K in whole steps, Less delay and Black
// frames for this console. Black frames ask once (FlashAsk), and say why when they can't be on. Saved as the console's own
// choice (pictureModel.ts `consoles`), which the launch reads between the game's and the emulator profile's (picture.rs).
import { useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "motion/react";
import { thumbSrc } from "../../artLoader";
import { emulationConsoleName } from "../../components/EmulationConsoleMark";
import { consoleTitle } from "./consoleShort";
import { useReadiness } from "./readiness";
import { useHints } from "../../components/Hints";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useStore } from "../../store";
import { useMeanings } from "../controls/useMeanings";
import { OptionsSheet } from "../ui/OptionsSheet";
import { eternalSettings, useEternal } from "../settings";
import { CURVE, SEC } from "../look/motion";
import { RUN_AHEAD_CONSOLES, effectiveValue, runAheadOn, toggled, whyText, withRunAhead, type PictureKey } from "./pictureModel";
import { savePicture, usePictureStatus } from "./picture";
import { lookFits, lookOf, type Look } from "./consoleModel";
import "./console-page.css";

/** The one question before black frames go on the first time (board M31Graphics). */
export function FlashAsk({ open, onAnswer }: { open: boolean; onAnswer: (on: boolean) => void }) {
  return <OptionsSheet open={open} title={t("Black frames flash the screen")} onClose={() => onAnswer(false)} initialId="off"
    context={t("The TV goes black 60 times a second. Some people don't notice it, others get tired eyes. If flashing can make you or anyone watching ill, leave it off.")}
    sections={[{ rows: [
      { id: "off", label: t("Leave it off"), run: () => onAnswer(false) },
      { id: "on", label: t("Turn it on"), run: () => onAnswer(true) },
    ] }]} />;
}

const LOOKS: { id: Look; name: string; sub: string }[] = [
  { id: "sharp", name: "Sharp", sub: "Clean pixels at 4K" },
  { id: "tube", name: "Tube TV", sub: "Best for TV consoles" },
  { id: "handheld", name: "Handheld screen", sub: "For Game Boy and Advance" },
];

type Row = { id: string; label: string; sub: string; on: boolean; off?: boolean; run: () => void; icon: ReactNode };

export function ConsolePicture({ console, onClose }: { console: string; onClose: () => void }) {
  const reduced = !!useReducedMotion();
  const picture = useEternal("picture");
  const status = usePictureStatus(undefined, true);
  const games = useStore((state) => state.games);
  const [focus, setFocus] = useState<{ row: number; col: number }>({ row: 0, col: 0 });
  const [ask, setAsk] = useState(false);
  const scope = { console };
  const readyName = useReadiness((state) => state.list?.find((item) => item.console === console)?.name);
  const name = consoleTitle(console, readyName, emulationConsoleName(console)); // Core 3.2.0 (tour E2)
  const look = lookOf(console, effectiveValue(picture, "look", scope));
  // His own game: the console's most recently played one with a wide picture.
  const shot = useMemo(() => games.filter((game) => game.emulationPlatform === console && game.installed)
    .sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0)).find((game) => game.art.hero?.[0] || game.art.cover?.[0]), [games, console]);
  const src = shot ? thumbSrc(shot.art.hero?.[0] ?? shot.art.cover[0], 768) : null;
  const offers120 = status?.screen?.offers120 ?? true;
  const ahead = RUN_AHEAD_CONSOLES.some((item) => item.id === console);
  const flip = (key: PictureKey) => void savePicture(toggled(eternalSettings().picture, key, scope));
  const black = effectiveValue(picture, "blackFrames", scope);

  const rows: Row[] = [
    { id: "tuned", label: "4K", sub: "Whole steps only, so every pixel is even", on: effectiveValue(picture, "tuned", scope), run: () => flip("tuned"),
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M7 15V9l2 3 2-3v6M14 9v6M14 12h3l-3-3M17 15l-3-3" /></svg> },
    ...(ahead ? [{ id: "ahead", label: "Less delay", sub: "Buttons answer a frame or two sooner", on: runAheadOn(picture, console),
      run: () => { const current = eternalSettings().picture; void savePicture(withRunAhead(current, console, !runAheadOn(current, console))); },
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z" /></svg> }] : []),
    { id: "black", label: "Black frames", sub: offers120 ? "Sharper movement, about half the brightness" : whyText("no120"), on: offers120 && black, off: !offers120,
      run: () => { if (!black && !eternalSettings().picture.flashWarned) setAsk(true); else flip("blackFrames"); },
      icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="5" width="7" height="14" rx="1.5" /><rect x="14" y="5" width="7" height="14" rx="1.5" fill="currentColor" /></svg> },
  ];
  // Why black frames can't be on here, as the board lists them (the 50 Hz and frame generation reasons belong to one game).
  const why = [
    ...(!offers120 ? [["Needs a 120 Hz screen", "This one doesn't offer 120 Hz"]] : []),
    ...(status?.streaming ? [["Off while streaming", "The handheld would see the flashing"]] : []),
    ...(["ps2", "ps3"].includes(console) && status && !status.presenter ? [["Waits for a trial", whyText("needsAddOn")]] : []),
  ];

  const pick = (choice: Look) => {
    if (!lookFits(console, choice)) return;
    const on = choice !== "sharp";
    if (effectiveValue(eternalSettings().picture, "look", scope) !== on) flip("look");
  };
  const step = (dr: number, dc: number) => {
    const row = Math.max(0, Math.min(rows.length, focus.row + dr));
    const col = row === 0 ? Math.max(0, Math.min(LOOKS.length - 1, focus.col + dc)) : 0;
    if (row === focus.row && col === focus.col) return "edge" as const;
    setFocus({ row, col });
  };
  const live = !ask;
  useInput((action) => {
    if (action === "up") return step(-1, 0);
    if (action === "down") return step(1, 0);
    if (action === "left") return step(0, -1);
    if (action === "right") return step(0, 1);
    return false;
  }, Layer.modal + 1, live);
  useMeanings("screen", {
    select: () => { if (focus.row === 0) pick(LOOKS[focus.col].id); else { const row = rows[focus.row - 1]; if (!row.off) row.run(); } return "silent"; },
    back: () => { onClose(); return "silent"; },
  }, Layer.modal + 1, live);
  useHints([["a", focus.row === 0 ? "Use this look" : "Change"], ["b", "Back"]], Layer.modal + 1, live);

  return createPortal(<motion.div className="core-picture-page" role="dialog" aria-label={t("Picture")}
    initial={{ opacity: 0, x: reduced ? 0 : 24 }} animate={{ opacity: 1, x: 0, transition: { duration: SEC.move, ease: CURVE.out } }}>
    <div className="core-picture-crumb">{`${t("Settings")}  ›  ${t("Emulation")}  ›  ${t(name)}`}</div>
    <h1>{t("Picture")}</h1>
    <div className="core-picture-looks">
      {LOOKS.map((item, n) => {
        const fits = lookFits(console, item.id);
        return <button type="button" key={item.id} disabled={!fits}
          className={`core-picture-look${look === item.id ? " is-chosen" : ""}${focus.row === 0 && focus.col === n ? " is-focused" : ""}${fits ? "" : " is-off"}`}
          onClick={() => { setFocus({ row: 0, col: n }); pick(item.id); }}>
          <span className="core-picture-frame" data-look={item.id} data-console={console}>
            {src ? <img src={src} alt="" draggable={false} /> : <span className="core-picture-blank" />}
          </span>
          <strong>{t(item.name)}</strong>
          <small>{t(fits ? item.sub : item.id === "handheld" ? "For Game Boy and Advance" : "For consoles made for a tube TV")}</small>
        </button>;
      })}
    </div>
    {src && <p className="core-picture-note">{t("Shown on your own game. The emulator draws the real thing.")}</p>}
    <ul className="core-picture-rows">
      {rows.map((row, n) => <li key={row.id}>
        <button type="button" className={`core-picture-row${focus.row === n + 1 ? " is-focused" : ""}`} disabled={row.off}
          onClick={() => { setFocus({ row: n + 1, col: 0 }); if (!row.off) row.run(); }} role="switch" aria-checked={row.on}>
          <span className="core-picture-row-icon">{row.icon}</span>
          <span className="core-picture-row-text"><strong>{t(row.label)}</strong><small>{t(row.sub)}</small></span>
          <span className={row.on ? "switch on" : "switch"} aria-hidden="true"><span /></span>
        </button>
      </li>)}
    </ul>
    {why.length > 0 && <div className="core-picture-why">
      <h2>{t("Black frames")}</h2>
      {why.map(([title, line]) => <div key={title}><strong>{t(title)}</strong><small>{t(line)}</small></div>)}
    </div>}
    <FlashAsk open={ask} onAnswer={(on) => {
      setAsk(false);
      const current = { ...eternalSettings().picture, flashWarned: true };
      void savePicture(on ? toggled(current, "blackFrames", scope) : current);
    }} />
  </motion.div>, document.body);
}
