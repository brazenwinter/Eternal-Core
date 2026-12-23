// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Home): a Continue watching row from Stremio, under Home's shelf. Down at
// the shelf opens it (after Holiday picks while they show), as the picks row does: it rises from the bottom; A opens the
// title in Streaming (Streaming's own page, which resumes it), X its Options, B or Up puts it away. Read from Streaming's
// own lists on this PC (cinemaState.ts), never from Stremio's servers: nothing is fetched to draw it. With no Stremio
// profile, or nothing half-watched, there is no row and no peek.
// 3.0.0 (2.5.0 tour, review L3: "revert continue watching to where it was before"): 2.4.0's version again, as he saw it:
// no row at rest, the small "Continue watching ▾" at the bottom right, Down from the shelf shows Holiday picks first and
// then slides the row up from the bottom, B or Up sinks it back, and the shelf and hero never move. 2.5.0's always-on row
// (bbed32c, board T24Home) is gone; its log line stays.
import { api } from "../../api";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { readCinemaAccount, readCinemaHistory } from "../../cinemaState";
import { useHints } from "../../components/Hints";
import { Img } from "../../components/Img";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useServiceLinks } from "../../serviceLinks";
import { useStore } from "../../store";
import { useReducedMotionSetting } from "../shell/marks";
import { useMeanings } from "../controls/useMeanings";
import { OptionsSheet, SHEET_ICONS } from "../ui/OptionsSheet";
import { setEternal, useEternal } from "../settings";
import { continueList, leftText, progressOf, type ContinueEntry, type WatchAccount, type WatchHistory } from "./continueRules";
import "./continue.css";

const useRow = create<{ open: boolean; index: number; list: ContinueEntry[] }>(() => ({ open: false, index: 0, list: [] }));

/** Home's shelf (or the Holiday picks row), Down at its edge: opens Continue watching when there's anything in it. */
export function coreContinueDown(): boolean {
  if (!useRow.getState().list.length) return false;
  useRow.setState({ open: true, index: 0 });
  return true;
}

function read(profile: string | null): ContinueEntry[] {
  if (!profile) return [];
  return continueList(readCinemaHistory(profile) as unknown as WatchHistory[], readCinemaAccount(profile) as unknown as WatchAccount[]);
}

function openTitle(entry: ContinueEntry) {
  useRow.setState({ open: false });
  useStore.setState({ view: "streaming", detailsId: null });
  // Streaming opens the title's page as soon as it's ready (watch/watch.ts holds the ask), as Core's search does.
  window.dispatchEvent(new CustomEvent("core:open-title", { detail: { type: entry.meta.type, id: entry.meta.id, name: entry.meta.name,
    poster: entry.meta.poster, background: entry.meta.background } }));
}

function left(entry: ContinueEntry) {
  const { h, m } = leftText(entry);
  return h ? t("{h} h {m} min left", { h, m }) : t("{m} min left", { m });
}

export function HomeContinue({ active }: { active: boolean }) {
  const enabled = useEternal("homeContinue") !== false;
  const profile = useServiceLinks((state) => state.stremioProfile);
  const onHome = useStore((state) => state.view === "home" && !state.detailsId && !state.overlay);
  const { open: wanted, index: rawIndex, list } = useRow();
  const [sheet, setSheet] = useState(false);
  const reduced = useReducedMotionSetting();
  // Read again each time Home comes back (Streaming writes its lists as you watch).
  useEffect(() => {
    if (!onHome) return;
    const next = enabled ? read(profile) : [];
    const key = (entries: ContinueEntry[]) => entries.map((entry) => `${entry.meta.id}:${entry.videoId}:${Math.round(entry.position)}`).join();
    const before = useRow.getState().list;
    if (key(next) !== key(before)) {
      useRow.setState({ list: next });
      if (next.length !== before.length) api.log("info", `[core:home] continue watching: ${next.length} title${next.length === 1 ? "" : "s"}`);
    }
  }, [onHome, profile, enabled]);
  useEffect(() => { if (!onHome && useRow.getState().open) useRow.setState({ open: false }); }, [onHome]);
  const open = wanted && onHome && list.length > 0;
  const index = Math.min(rawIndex, Math.max(0, list.length - 1));
  const current = list[index];
  const close = () => { setSheet(false); useRow.setState({ open: false }); };

  const live = active && open && !sheet;
  useMeanings("screen", {
    select: () => { if (current) openTitle(current); },
    back: close,
    options: () => setSheet(true),
  }, Layer.view + 2, live);
  useInput((action) => {
    switch (action) {
      case "left": return index > 0 ? useRow.setState({ index: index - 1 }) : "edge";
      case "right": return index < list.length - 1 ? useRow.setState({ index: index + 1 }) : "edge";
      case "up": return close();
      case "down": return "edge";
      default: return false;
    }
  }, Layer.view + 2, live);
  useHints([["a", "Watch"], ["x", "Options"], ["b", "Back"]], Layer.view + 2, live);

  // Closing plays the rise backwards, as Holiday picks do.
  const [shown, setShown] = useState(open);
  const [closing, setClosing] = useState(false);
  useLayoutEffect(() => {
    if (open) { setShown(true); setClosing(false); }
    else if (shown) setClosing(true);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = open || shown;
  const cards = useMemo(() => list.map((entry, position) => {
    const series = entry.meta.type === "series";
    return <button key={`${entry.meta.type}:${entry.meta.id}`} type="button" className={`core-cw-card${position === index ? " is-focused" : ""}`}
      onClick={() => openTitle(entry)} onMouseEnter={() => useRow.setState({ index: position })}>
      <span className="core-cw-art">
        <Img srcs={[entry.meta.background, entry.meta.poster].filter((src): src is string => !!src)} hero />
        <span className="core-cw-progress" aria-hidden="true"><b style={{ width: `${Math.round(progressOf(entry) * 100)}%` }} /></span>
      </span>
      <span className="core-cw-name">{entry.meta.name}</span>
      <span className="core-cw-sub">{series && entry.title && entry.title !== entry.meta.name ? `${entry.title} · ${left(entry)}` : left(entry)}</span>
    </button>;
  }), [list, index]);
  if (!enabled || !onHome || !list.length) return null;
  return <>
    {!visible && <div className="core-cw-peek" aria-hidden="true">{t("Continue watching")}<span className="core-cw-peek-arrow">▾</span></div>}
    {visible && <section className={`core-cw${closing && !open ? " is-closing" : ""}`} data-reduced={reduced || undefined} aria-label={t("Continue watching")}
      inert={!open} onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && closing && !open) { setShown(false); setClosing(false); }
      }}>
      <header className="core-cw-head"><h2>{t("Continue watching")}</h2><span>{t("From Stremio")}</span></header>
      <div className="core-cw-row"><div className="core-cw-track" style={{ translate: `${-Math.max(0, index - 3) * 20.375}rem 0` }}>{cards}</div></div>
    </section>}
    <OptionsSheet open={sheet} context={current?.meta.name ?? t("Continue watching")} onClose={() => setSheet(false)} sections={[{ rows: [
      ...(current ? [{ id: "watch", label: t("Watch"), sub: t("Opens it in Streaming, where you left off"), icon: SHEET_ICONS.play, run: () => openTitle(current) }] : []),
      { id: "streaming", label: t("Go to Streaming"), icon: SHEET_ICONS.library, chevron: true, run: () => { close(); useStore.setState({ view: "streaming", detailsId: null }); } },
      { id: "hide", label: t("Hide this row on Home"), sub: t("Home info in Settings brings it back"), icon: SHEET_ICONS.eye,
        run: () => { close(); void setEternal({ homeContinue: false }); } },
    ] }]} />
  </>;
}
