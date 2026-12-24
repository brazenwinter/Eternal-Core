// Core 3.2.0 (his 3.1.0 tour E5, board Tour31Cores, "Move from EmuDeck to Core"): one screen, from Settings › Emulation.
// Left: what's copied into Core's copies (saves, save states, settings, controller setups; system files from RomM) and that
// nothing is moved or deleted. Right: each console with the emulator it moves to and a switch. Start moving runs them one
// after another in the background, each in Activities; B leaves and the moving carries on. An emulator Core has no checked
// copy of shows why and stays as it is (its console page offers the set-up button).
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence } from "motion/react";
import { useHints } from "../../components/Hints";
import { t } from "../../i18n";
import { useInput, type Action } from "../../input";
import { useStore } from "../../store";
import { useMeanings } from "../controls/useMeanings";
import { PAGE_PRIORITY, SavePage } from "../saves/SavesPage";
import { closeCoreMove, moveRows, startMoving, useCoreMove } from "./coreSetup";
import { RETROARCH_CORES, coreFile, emulatorLabel, emulatorLine, groupName, type MoveRow } from "./coreSetupRules";
import { useReadiness } from "./readiness";
import "./move-emudeck.css";

const CHECK = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 12.5 4 4 8-9" /></svg>;
const SHIELD = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 19 6v5.5c0 4.4-3 7.6-7 9.5-4-1.9-7-5.1-7-9.5V6Z" /><path d="m9 12 2 2 4-4" /></svg>;
const CART = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="M5 4h14v11H5zM8 15v5h8v-5" /><path d="M9 8h6" strokeLinecap="round" /></svg>;
const DISC = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="2.2" /></svg>;
const HAND = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="2.5" /><path d="M9 6h6v5H9z" /></svg>;
const HANDHELDS = new Set(["gb", "gbc", "gba", "nds", "3ds", "psp", "vita", "switch"]);
const DISCS = new Set(["gc", "wii", "wiiu", "ps1", "ps2", "ps3", "ps4", "saturn", "dreamcast", "xbox", "xbox360"]);
const iconOf = (console: string) => HANDHELDS.has(console) ? HAND : DISCS.has(console) ? DISC : CART;

const COPIED: [string, string][] = [
  ["Saves", "Each one checked after copying"],
  ["Save states", "Kept per game"],
  ["Emulator settings", "Per console, then set for your TV"],
  ["Controller setups", "Your Wii Remotes too"],
  ["System files", "From your RomM, not from EmuDeck"],
];

export function MoveFromEmuDeck() {
  const open = useCoreMove((state) => state.open);
  return <AnimatePresence>{open && <MovePage key="move" />}</AnimatePresence>;
}

type Zone = { zone: "rows"; at: number } | { zone: "buttons"; at: number };

function MovePage() {
  const copies = useCoreMove((state) => state.copies);
  const picked = useCoreMove((state) => state.picked);
  const steps = useCoreMove((state) => state.steps);
  useReadiness((state) => state.list);
  const saved = useStore((state) => state.settings?.aster?.emulatorProfiles);
  const rows = useMemo(() => moveRows(), [copies, saved]); // eslint-disable-line react-hooks/exhaustive-deps
  const [focus, setFocus] = useState<Zone>({ zone: "rows", at: 0 });
  useEffect(() => { if (!rows.length) setFocus({ zone: "buttons", at: 1 }); }, [rows.length]);
  const isOn = (row: MoveRow) => row.checked && picked[row.profileId] !== false && steps[row.profileId]?.state !== "done";
  const chosen = rows.filter(isOn);
  const toggle = (row: MoveRow) => {
    if (!row.checked) return;
    useCoreMove.setState((state) => ({ picked: { ...state.picked, [row.profileId]: !(state.picked[row.profileId] !== false) } }));
  };
  const start = () => { if (chosen.length) { startMoving(chosen); closeCoreMove(); } };
  const coreOf = (row: MoveRow) => row.preset === "retroarch" ? RETROARCH_CORES[row.consoles[0]]?.core ?? null : null;
  const profileCore = (row: MoveRow) => {
    const profile = saved?.find((entry) => entry.id === row.profileId);
    return profile ? coreFile(profile.arguments) : null;
  };

  useInput((action: Action, _repeat, phase) => {
    if (phase === "release") return false;
    if (focus.zone === "rows") {
      if (action === "up") { if (focus.at === 0) return "edge"; setFocus({ zone: "rows", at: focus.at - 1 }); return; }
      if (action === "down") { setFocus(focus.at + 1 < rows.length ? { zone: "rows", at: focus.at + 1 } : { zone: "buttons", at: 0 }); return; }
      if (action === "a") { const row = rows[focus.at]; if (row) toggle(row); return; }
      if (action === "left" || action === "right") return "edge";
      return false;
    }
    if (action === "up") { if (!rows.length) return "edge"; setFocus({ zone: "rows", at: rows.length - 1 }); return; }
    if (action === "down") return "edge";
    if (action === "left" || action === "right") {
      const at = action === "left" ? 0 : 1;
      if (at === focus.at) return "edge";
      setFocus({ zone: "buttons", at }); return;
    }
    if (action === "a") { if (focus.at === 0) start(); else closeCoreMove(); return; }
    return false;
  }, PAGE_PRIORITY);
  useMeanings("screen", { back: () => closeCoreMove() }, PAGE_PRIORITY);
  useHints([["a", focus.zone === "rows" ? "Switch" : focus.at === 0 ? "Start moving" : "Not now"], ["b", "Back"]], PAGE_PRIORITY);

  const consoles = rows.reduce((total, row) => total + row.consoles.length, 0);
  return <SavePage label={t("Move from EmuDeck to Core")}>
    <div className="core-sv-crumb">{t("Settings  ›  Emulation")}</div>
    <h1 className="core-sv-title">{t("Move from EmuDeck to Core")}</h1>
    <p className="core-mv-intro">{t("Core sets up its own checked copy of each emulator, then copies what's yours into it. EmuDeck stays exactly as it is.")}</p>
    <div className="core-mv-body">
      <section className="core-mv-group core-mv-copied">
        <h2>{t("Copied into Core's copies")}</h2>
        <ul>{COPIED.map(([title, sub]) => <li key={title}><span className="core-mv-tick">{CHECK}</span><div><b>{t(title)}</b><small>{t(sub)}</small></div></li>)}</ul>
        <div className="core-mv-safe"><span className="core-mv-shield">{SHIELD}</span><div><b>{t("Nothing is moved or deleted")}</b>
          <small>{t("EmuDeck's emulators, saves and your games stay where they are. A restore point is made first.")}</small></div></div>
      </section>
      <section className="core-mv-group core-mv-consoles">
        <h2>{t("Consoles")}<span>{rows.length ? t("{n} to move", { n: consoles }) : ""}</span></h2>
        {!rows.length ? <p className="core-sv-quiet">{copies === null ? t("Looking at your emulators…") : t("Every console already plays on Core's own copy.")}</p>
          : <div className="core-mv-rows">{rows.map((row, index) => {
            const step = steps[row.profileId];
            const sub = !row.checked ? t("No checked copy of {name} here. Its console page offers to set it up.", { name: emulatorLabel(row.preset) })
              : step ? t(step.line) : t(emulatorLine(row.preset, profileCore(row) ?? coreOf(row)));
            const on = isOn(row);
            return <div key={row.profileId} role="switch" aria-checked={on} aria-disabled={!row.checked} data-ui-click=""
              className={`core-mv-row core-sv-focus${focus.zone === "rows" && focus.at === index ? " is-focused" : ""}${row.checked ? "" : " is-off"}${step ? ` is-${step.state}` : ""}`}
              onClick={() => { setFocus({ zone: "rows", at: index }); toggle(row); }}>
              <span className="core-mv-icon">{iconOf(row.consoles[0] ?? "")}</span>
              <div className="core-mv-text"><b>{groupName(row.consoles)}</b><small>{sub}</small></div>
              <span className={on ? "switch on" : "switch"} aria-hidden="true"><span /></span>
            </div>;
          })}</div>}
      </section>
    </div>
    <div className="core-mv-foot">
      <button type="button" className={`core-mv-button is-primary core-sv-focus${focus.zone === "buttons" && focus.at === 0 ? " is-focused" : ""}`}
        disabled={!chosen.length} onClick={start}>{t("Start moving")}</button>
      <button type="button" className={`core-mv-button core-sv-focus${focus.zone === "buttons" && focus.at === 1 ? " is-focused" : ""}`} onClick={closeCoreMove}>{t("Not now")}</button>
      <span className="core-mv-foot-line">{t("You can keep using Core; each console shows in Activities. Close its emulator first.")}</span>
    </div>
  </SavePage>;
}
