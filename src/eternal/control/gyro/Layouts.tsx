// Core 3.0.0 (board M3Layouts): Layouts, from Core Control's Options. Three tabs with the same look (L1/R1): From Steam (your own
// Steam layouts, read from this PC and checked against the controller in your hands; what it can't do is in amber and left out),
// Files (send a profile out to this PC (3.2.0: Core's own folder, never Documents or OneDrive) or a USB stick, or bring one in) and Yours (every profile you've made, by game).
// Only your own: there's no community browser, as you decided. A copy, never a move: Steam's layout isn't changed.
import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { useHints } from "../../../components/Hints";
import { errorText, t } from "../../../i18n";
import { reportProblem } from "../../notices/problem";
import { useInput } from "../../../input";
import { toast, useStore } from "../../../store";
import { useMeanings } from "../../controls/useMeanings";
import { controlProfiles, type Kind, type Profile } from "../api";
import { padFor } from "../controls";
import { profileExport, profileFiles, profileImport, profilePlaces, steamLayouts, steamLayoutUse, type Place, type ProfileFileEntry, type SteamLayout } from "./api";
import { layoutStatus, layoutWhen } from "./model";

type Tab = "steam" | "files" | "yours";
const TABS: [Tab, string][] = [["steam", "From Steam"], ["files", "Files"], ["yours", "Yours"]];

type Item =
  | { kind: "steam"; layout: SteamLayout; name: string }
  | { kind: "send"; place: Place }
  | { kind: "file"; file: ProfileFileEntry }
  | { kind: "yours"; profile: Profile };

const log = (line: string) => { void import("../../../api").then(({ api }) => api.log("info", `[core:control] ${line}`)).catch(() => {}); };

export function LayoutsPage({ kind, padLabel, profile, game, priority, onUsed, onClose }: {
  kind: Kind; padLabel: string; profile: Profile | null; game: { id: string; name: string } | null; priority: number;
  /** A profile was made or chosen: the page shows it. */
  onUsed: (profile: Profile) => void; onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>("steam");
  const [row, setRow] = useState(0);
  const [layouts, setLayouts] = useState<SteamLayout[] | null>(null);
  const [places, setPlaces] = useState<Place[]>([]);
  const [files, setFiles] = useState<ProfileFileEntry[]>([]);
  const [mine, setMine] = useState<Profile[]>([]);
  const games = useStore((state) => state.games);
  const root = useRef<HTMLDivElement>(null);

  const reload = () => {
    steamLayouts(kind).then(setLayouts).catch((error) => { setLayouts([]); log(`Steam layouts unreadable: ${String(error)}`); });
    profilePlaces().then(setPlaces).catch(() => setPlaces([]));
    profileFiles(kind).then(setFiles).catch(() => setFiles([]));
    controlProfiles(kind).then((all) => setMine( // Core 3.4.0 (N1195): only this controller's own
      all.filter((item) => !item.id.startsWith("default.")))).catch(() => setMine([]));
  };
  useEffect(reload, [kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const nameOfApp = (layout: SteamLayout) => {
    const owned = layout.appid ? games.find((g) => g.source === "steam" && g.sourceId === String(layout.appid)) : undefined;
    return owned?.name ?? (layout.title || layout.folder);
  };
  const items: Item[] = useMemo(() => {
    if (tab === "steam") return (layouts ?? []).map((layout) => ({ kind: "steam" as const, layout, name: nameOfApp(layout) }));
    if (tab === "files") return [...places.map((place) => ({ kind: "send" as const, place })), ...files.map((file) => ({ kind: "file" as const, file }))];
    return [...mine].sort((a, b) => (a.gameName ?? a.name).localeCompare(b.gameName ?? b.name)).map((item) => ({ kind: "yours" as const, profile: item }));
  }, [tab, layouts, places, files, mine, games]); // eslint-disable-line react-hooks/exhaustive-deps
  const item = items[Math.min(row, items.length - 1)];
  useEffect(() => { root.current?.querySelector(".is-focused")?.scrollIntoView({ block: "nearest" }); }, [row, tab]);

  const use = async (target: Item | undefined, asProfile = false) => {
    if (!target) return;
    try {
      if (target.kind === "steam") {
        if (target.layout.status === "steam") { toast(t("This game is built around Steam's own actions, so it stays with Steam"), "info"); return; }
        const made = await steamLayoutUse(target.layout.id, kind, asProfile || !game ? null : game.id, asProfile || !game ? null : game.name);
        toast(asProfile || !game ? t("Saved as a profile: {name}", { name: made.name }) : t("{game} now uses your Steam layout", { game: game.name }), "info");
        onUsed(made);
      } else if (target.kind === "send") {
        if (!profile) return;
        const name = await profileExport(profile.id, target.place.id);
        toast(t("Saved to {place}: {name}", { place: t(target.place.label), name }), "info");
        reload();
      } else if (target.kind === "file") {
        if (!target.file.usable) { toast(t(target.file.note), "info"); return; }
        const made = await profileImport(target.file.place, target.file.file, kind);
        toast(t("Brought in: {name}", { name: made.name }), "info");
        onUsed(made);
      } else {
        onUsed(target.profile);
      }
    } catch (error) {
      // 3.0.0 (M6): what didn't happen, and one way to try again (notices/problem.ts).
      const what = target.kind === "send" ? t("The profile wasn't saved there") : target.kind === "file" ? t("That profile file wasn't brought in")
        : target.kind === "steam" ? t("The Steam layout wasn't brought over") : t("That profile wasn't used");
      reportProblem({ area: "control", what, why: errorText(error), action: { label: t("Try again"), run: () => use(target, asProfile) }, error });
    }
  };

  useInput((action) => {
    if (action === "home") return false; // Orbit and Activities (L3, R3) come first everywhere (shellButtons.ts)
    if (action === "up" || action === "down") {
      const next = row + (action === "up" ? -1 : 1);
      if (next < 0 || next >= items.length) return "edge";
      setRow(next); return;
    }
    if (action === "a") { void use(item); return; }
    if (action === "b") { onClose(); return; }
    return "silent";
  }, priority);
  useMeanings("screen", {
    tabs: (side) => {
      const at = TABS.findIndex(([id]) => id === tab) + side;
      if (at < 0 || at >= TABS.length) return "edge";
      setTab(TABS[at][0]); setRow(0);
    },
    // X: the other way to use it (a Steam layout as a profile of your own rather than this game's).
    options: () => { if (item?.kind === "steam") void use(item, true); else return "edge"; },
  }, priority + 1);
  const useLabel = item?.kind === "send" ? "Save here" : item?.kind === "file" ? "Bring in" : "Use";
  useHints([["a", useLabel], ["x", "Options: save as a profile"], [["lb", "rb"], "Tabs"], ["b", "Back"]], priority);

  const detail = (() => {
    if (!item) return <div className="core-ctl-q">{tab === "steam" ? t("No Steam layouts of yours on this PC.") : tab === "files" ? t("Nothing to bring in yet.") : t("No profiles of your own yet.")}</div>;
    if (item.kind === "steam") {
      const layout = item.layout;
      return <>
        <h2>{item.name}</h2>
        <div className="core-ctl-q">{layout.status === "steam" ? t("Uses Steam's own in-game actions, so it stays with Steam") : t("{came} of {total} come across", { came: layout.came, total: layout.total })}</div>
        <div className="core-m3-detail-rows">
          {layout.rows.map(([what, how]) => <div key={what + how} className="core-ctl-row"><span className="core-ctl-m">{t(what)}</span><span>{how}</span></div>)}
          {layout.leftOut.map(([what, why], n) => <div key={`o${n}`} className="core-ctl-row is-amber"><span>{t(what)}</span><span>{t(why)}</span></div>)}
        </div>
        <div className="core-m3-foot">{t("Your Steam layout isn't changed.")}</div>
      </>;
    }
    if (item.kind === "send") return <>
      <h2>{t("Save this profile as a file")}</h2>
      <div className="core-ctl-q">{profile ? `${profile.gameName || profile.name}, ${t(padLabel)}` : t("Choose a profile first")}</div>
      <div className="core-m3-foot">{t("About 4 KB. A profile file holds buttons and settings, and nothing about you or your accounts.")}</div>
    </>;
    if (item.kind === "file") return <>
      <h2>{item.file.name}</h2>
      <div className={item.file.usable ? "core-ctl-q" : "core-ctl-q is-amber"}>{t(item.file.note)}</div>
      <div className="core-m3-foot">{t("A file can't run anything. If a pick would open a program, it's left out.")}</div>
    </>;
    return <>
      <h2>{item.profile.gameName || item.profile.name}</h2>
      <div className="core-ctl-q">{t(padFor(item.profile.kind).label)}</div>
    </>;
  })();

  return <motion.div className="core-ctl-sheet core-m3-layouts" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} role="dialog" aria-label={t("Layouts")}>
    <div className="core-m3-layouts-frame">
      <div className="core-m3-layouts-top">
        <h1>{t("Layouts")}</h1><span className="core-ctl-pill">{padLabel}</span>
        <span className="core-m3-tabs" role="tablist">{TABS.map(([id, label]) => <span key={id} role="tab" aria-selected={id === tab} className={`core-ctl-chip${id === tab ? " is-on is-focused" : ""}`}>{t(label)}</span>)}</span>
      </div>
      <div className="core-m3-layouts-body">
        <div className="core-m3-layouts-list" ref={root} role="listbox">
          {tab === "steam" && layouts === null && <div className="core-ctl-q">{t("Reading your Steam layouts…")}</div>}
          {items.map((entry, n) => {
            const focused = n === row;
            if (entry.kind === "steam") {
              const status = layoutStatus(entry.layout.status);
              return <div key={entry.layout.id} className={`core-ctl-opt core-m3-entry${focused ? " is-focused" : ""}`}>
                <span><b>{entry.name}</b><small>{entry.layout.status === "steam" ? t("Uses Steam's own in-game actions") : t(layoutWhen(entry.layout.changed))}</small></span>
                <em className={`is-${status.tone}`}>{t(status.text)}</em>
              </div>;
            }
            if (entry.kind === "send") return <div key={entry.place.id} className={`core-ctl-opt core-m3-entry${focused ? " is-focused" : ""}`}>
              <span><b>{t(entry.place.label)}</b><small>{entry.place.sub}</small></span><em>{t("Send one out")}</em></div>;
            if (entry.kind === "file") return <div key={entry.file.place + entry.file.file} className={`core-ctl-opt core-m3-entry${focused ? " is-focused" : ""}`}>
              <span><b>{entry.file.name}</b><small>{t(entry.file.note)}</small></span><em className={entry.file.usable ? "is-fits" : "is-some"}>{entry.file.usable ? t("Use") : t("Skipped")}</em></div>;
            return <div key={entry.profile.id} className={`core-ctl-opt core-m3-entry${focused ? " is-focused" : ""}`}>
              <span><b>{entry.profile.gameName || entry.profile.name}</b><small>{t(padFor(entry.profile.kind).label)}</small></span></div>;
          })}
        </div>
        <aside className="core-m3-layouts-detail">{detail}</aside>
      </div>
    </div>
  </motion.div>;
}
