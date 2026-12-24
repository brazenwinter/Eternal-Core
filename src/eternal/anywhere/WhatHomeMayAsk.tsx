// Core 3.2.0, Settings › Home Assistant › What home may ask (board M32Anywhere): a switch for each thing Jarvis may do on the
// TV when he's asked on the phone or in the kitchen, all on as drawn. The last line is fixed: locks, the garage and the alarm
// are only ever a tap on his phone, never something Core does. X: options (all on, all off), as on every screen.
import { useState } from "react";
import { t } from "../../i18n";
import { Layer } from "../../input";
import type { Hint } from "../../components/Hints";
import type { PanelRow } from "../../components/PanelList";
import { SettingsPopup } from "../../components/SettingsPopup";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { Switch } from "../devices/Overlay";
import { useMeanings } from "../controls/useMeanings";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { settingNotSaved } from "../notices/problem";
import { askAllowed, HOME_ASKS, type HomeAsk } from "./anywhereRules";
import "./anywhere.css";

/** The board's glyphs (k31/k32 kit), 24 × 24, drawn with a stroke. */
const GLYPHS: Record<HomeAsk | "lock", string[]> = {
  launch: ["M7 8h10a4 4 0 0 1 4 4.5c-.3 3-1.3 5.5-3 5.5-1.5 0-2-2-3.5-2h-5C8 16 7.5 18 6 18c-1.7 0-2.7-2.5-3-5.5A4 4 0 0 1 7 8z",
    "M8 11v3M6.5 12.5h3M16 11.5v.01M17.5 13.5v.01"],
  media: ["M8 5.5v13l10.5-6.5z"],
  volume: ["M4 9.5h3.5L12 6v12l-4.5-3.5H4z", "M15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10"],
  search: ["M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0z", "M15.5 15.5L21 21"],
  movie: ["M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z", "M7.5 5v14M16.5 5v14M3 9.7h4.5M3 14.3h4.5M16.5 9.7H21M16.5 14.3H21"],
  sleep: ["M17 3.5A8.5 8.5 0 1 0 20.5 15 7 7 0 0 1 17 3.5z"],
  lock: ["M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z", "M8 11V8a4 4 0 0 1 8 0v3"],
};

export function AskGlyph({ name }: { name: HomeAsk | "lock" }) {
  return <svg className="core-anywhere-glyph" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round">{GLYPHS[name].map((d) => <path key={d} d={d} />)}</svg>;
}

/** Each switch as drawn: what it lets home do, and the short line under it. */
export const ASK_ROWS: [HomeAsk, string, string][] = [
  ["launch", "Open and resume games", "Open a game, or pick up a suspended one"],
  ["media", "Play, pause and skip", "Films, episodes, music and podcasts"],
  ["volume", "Volume and mute", "Up, down, or a number"],
  ["search", "Search", "Looks it up and leaves it on the TV"],
  ["movie", "Movie mode", "A video starts and home knows"],
  ["sleep", "Sleep with the house", "Never while a game runs"],
];

function save(change: Partial<Record<HomeAsk, boolean>>) {
  const next = { ...eternalSettings().haAllow, ...change };
  void setEternal({ haAllow: next }).catch((error) => settingNotSaved(t("What home may ask"), () => save(change), error, "anywhere"));
}

export function WhatHomeMayAsk({ onClose }: { onClose: () => void }) {
  const allow = useEternal("haAllow");
  const [sheet, setSheet] = useState(false);
  useMeanings("item", { options: () => { setSheet(true); return "silent"; } }, Layer.modal + 1, !sheet);
  const rows: PanelRow[] = ASK_ROWS.map(([key, label, detail]) => {
    const on = askAllowed(allow, key);
    return { id: `core-ha-ask-${key}`, label: t(label), detail: t(detail), leading: <AskGlyph name={key} />,
      value: <Switch on={on} />, run: () => save({ [key]: !on }) };
  });
  rows.push({ id: "core-ha-ask-security", label: t("Locks, garage, alarm: only on your phone"), leading: <AskGlyph name="lock" />,
    detail: t("Core never does these, by voice or from home. They stay a tap on your phone."), readOnly: true });
  const sheetRows: SheetRow[] = [
    { id: "all-on", label: t("Turn them all on"), icon: SHEET_ICONS.check, run: () => save(Object.fromEntries(HOME_ASKS.map((key) => [key, true]))) },
    { id: "all-off", label: t("Turn them all off"), sub: t("Home can still see what's playing"), icon: SHEET_ICONS.close,
      run: () => save(Object.fromEntries(HOME_ASKS.map((key) => [key, false]))) },
  ];
  const hints: Hint[] = [["x", "Options"]];
  const heading = <span className="core-anywhere-heading"><small>{t("Settings")} › Home Assistant</small>{t("What home may ask")}</span>;
  return <>
    <SettingsPopup label={t("What home may ask")} heading={heading} rows={rows} extraHints={hints} active={!sheet} onClose={onClose}
      className="core-anywhere-page" />
    <OptionsSheet open={sheet} title={t("What home may ask")} sections={[{ rows: sheetRows }]} onClose={() => setSheet(false)} priority={Layer.modal + 6} />
  </>;
}
