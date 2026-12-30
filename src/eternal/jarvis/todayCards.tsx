// Core 3.2.0, a more useful Jarvis page (board M32Jarvis, signed off 24 Dec 2026): Today's three new cards, from what Core already
// knows. Watch next (Stremio's Continue watching, read on this PC), Close to finishing (HowLongToBeat's time to beat against his
// own play time) and Your PC needs (the Health page's checks and the game drives' room). A on a card does its one thing (watch,
// open the game, or the sheet of what the PC needs, each with one press that fixes it); X on a card is its Options, with
// "Not this one", which drops that suggestion for good. A card with nothing to say isn't there. Logged as [core:home], counts
// and kinds only. The rules are pure in todayRules.ts.
import { isAdult } from "../adult/adult"; // Core 3.5.0 (drawing 61)
import { useEffect, useMemo, useState } from "react";
import { api, isTauri, type InstalledDrive } from "../../api";
import { readCinemaAccount, readCinemaHistory, readCinemaLibrary } from "../../cinemaState";
import { t } from "../../i18n";
import { openAsterSettings } from "../../settingsRoute";
import { launchFromDetails, openGameDetails, useStore, isGame } from "../../store";
import { useServiceLinks } from "../../serviceLinks";
import { completedOn } from "../game/complete";
import { continueArt, continueList, knownMetas, type WatchAccount, type WatchHistory, type WatchMeta } from "../home/continueRules";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { useBackups } from "../system/backup";
import { checkHealth, openHealthPage, runFix, useHealth } from "../system/health";
import { OptionsSheet, SHEET_ICONS, type SheetRow, type SheetSection } from "../ui/OptionsSheet";
import { isTool } from "../utilities";
import type { HubIcon } from "./HomeTile";
import { addNotThis, closeToFinishing, durationWords, episodeOf, finishKey, finishLine, minutesLeft, pcCard, pcKey, pcNeeds, pcPromise, watchKey, watchNext,
  storyLeft, type FinishGame, type PcNeed, type WatchEntry } from "./todayRules";
import { useAchievementLists } from "../achievements/data"; // 3.4.0 (tour 22): story achievements

export type TodayCard = { id: string; label: string; value: string; detail: string; icon: HubIcon; run?: () => void;
  /** 3.2.0: the board's big cards: art behind (darkened to the left), a progress bar, an amber or green caption. */
  art?: string[]; bar?: number; tone?: "warn" | "ok";
  /** 3.2.0: X on the card: its own Options, with Not this one. */
  sheet?: { title: string; context: string; rows: SheetRow[] } };
export type BriefLine = { icon: HubIcon; text: string; tone?: "warn" };

const log = (line: string) => api.log("info", `[core:home] jarvis today: ${line}`);

function notThis(key: string, kind: string) {
  void setEternal({ jarvisNotThis: addNotThis(eternalSettings().jarvisNotThis, key) });
  log(`not this one (${kind})`);
}

const notThisRow = (key: string, kind: string): SheetRow => ({ id: "not-this", label: t("Not this one"), sub: t("He won't bring it up again"),
  icon: SHEET_ICONS.close, run: () => notThis(key, kind) });

function openTitle(entry: WatchEntry) {
  useStore.setState({ view: "streaming", detailsId: null });
  // Streaming opens the title's page as soon as it's ready and resumes it there (watch/watch.ts), as Home's row does.
  window.dispatchEvent(new CustomEvent("core:open-title", { detail: { type: entry.meta.type, id: entry.meta.id, name: entry.meta.name,
    poster: entry.meta.poster, background: entry.meta.background } }));
}

// ---- What feeds the cards ----------------------------------------------------------------------------------------------

function useWatchList(active: boolean): { list: WatchEntry[]; known: Record<string, WatchMeta> } {
  const profile = useServiceLinks((state) => state.stremioProfile);
  const [read, setRead] = useState<{ list: WatchEntry[]; known: Record<string, WatchMeta> }>({ list: [], known: {} });
  useEffect(() => {
    if (!active || !profile) { if (!profile) setRead({ list: [], known: {} }); return; }
    try {
      const history = readCinemaHistory(profile) as unknown as WatchHistory[];
      const list = continueList(history, readCinemaAccount(profile) as unknown as WatchAccount[]);
      const known = knownMetas([...history.map((item) => item.meta), ...readCinemaLibrary(profile).map((item) => item.meta as unknown as WatchMeta)]);
      setRead({ list, known });
    } catch { setRead({ list: [], known: {} }); }
  }, [active, profile]);
  return read;
}

let drivesKept: { at: number; drives: InstalledDrive[] } | null = null;
function useDrives(active: boolean): InstalledDrive[] {
  const [drives, setDrives] = useState<InstalledDrive[]>(drivesKept?.drives ?? []);
  useEffect(() => {
    if (active && drivesKept) setDrives(drivesKept.drives); // a read that finished while away, or one the sheet made
    if (!active || !isTauri || (drivesKept && Date.now() - drivesKept.at < 10 * 60_000)) return;
    let live = true;
    void api.installedDrives().then((list) => { drivesKept = { at: Date.now(), drives: list }; if (live) setDrives(list); }, () => {});
    return () => { live = false; };
  }, [active]);
  return drives;
}

export function useNewTodayCards(active: boolean, openPc: () => void): { cards: TodayCard[]; lines: BriefLine[]; needs: PcNeed[] } {
  const hidden = useEternal("jarvisNotThis");
  const games = useStore((state) => state.games);
  const { list: watching, known } = useWatchList(active);
  const playable = useMemo(() => games.filter((game) => !game.hidden && isGame(game) && !isTool(game) && !isAdult(game)), [games]); // 3.5.0: never an adult game (Watch next, Close to finishing)
  const tick = useAchievementLists((state) => state.lists); // 3.4.0 (tour 22): story achievements, not times to beat
  const saidNear = useEternal("jarvisNearEnd");
  const rows = useHealth((state) => state.rows);
  const checked = useHealth((state) => state.checkedAt);
  const drives = useDrives(active);
  const result = useMemo(() => {
    const cards: TodayCard[] = [];
    const lines: BriefLine[] = [];
    // Watch next
    const watch = watchNext(watching, hidden);
    if (watch) {
      const episode = episodeOf(watch.videoId);
      const left = minutesLeft(watch);
      const art = continueArt(watch, known[`${watch.meta.type}:${watch.meta.id}`]);
      const detail = episode ? t("Season {s}, episode {e} · {left} left", { s: episode.season, e: episode.episode, left: durationWords(left) })
        : t("{left} left", { left: durationWords(left) });
      cards.push({ id: "watch", label: t("Watch next"), icon: "film", value: watch.meta.name, detail, run: () => openTitle(watch),
        art: [...art.wide.map((pick) => pick.src), ...(art.poster ? [art.poster] : [])],
        sheet: { title: watch.meta.name, context: t("Watch next"), rows: [
          { id: "watch", label: t("Watch"), sub: t("Carry on where you left off"), icon: SHEET_ICONS.play, run: () => openTitle(watch) },
          { id: "streaming", label: t("Go to Streaming"), icon: SHEET_ICONS.library, chevron: true, run: () => useStore.setState({ view: "streaming", detailsId: null }) },
          notThisRow(watchKey(watch), "watch next"),
        ] } });
      lines.push({ icon: "film", text: episode ? t("{name}: season {s}, episode {e} is where you left it.", { name: watch.meta.name, s: episode.season, e: episode.episode })
        : t("{name} has {left} to go.", { name: watch.meta.name, left: durationWords(left) }) });
    }
    // Close to finishing
    const byId = new Map(playable.map((game) => [game.id, game]));
    // 3.4.0 (tour 22): close only from story achievements or his own answer, never from the story's usual length.
    const kept = useAchievementLists.getState().lists;
    const picks = closeToFinishing(playable as FinishGame[], (game) => storyLeft(kept[game.id]?.list), Date.now() / 1000, hidden,
      (game) => !!completedOn(game.id), saidNear ?? []);
    const near = picks[0];
    if (near) {
      const game = byId.get(near.game.id)!;
      const art = game.art.hero.length ? game.art.hero : game.art.cover;
      const line = finishLine(near);
      cards.push({ id: "finish", label: t("Close to finishing"), icon: "trophy", value: game.name, detail: t(line), art, bar: near.progress,
        run: () => openGameDetails(game),
        sheet: { title: game.name, context: t("Close to finishing"), rows: [
          { id: "play", label: t("Play"), sub: t("Carry on where you left it"), icon: SHEET_ICONS.play, run: () => { openGameDetails(game); void launchFromDetails(game); } },
          { id: "left", label: t("What's left"), sub: t(line), icon: SHEET_ICONS.star, chevron: true, run: () => openGameDetails(game) },
          notThisRow(finishKey(game), "close to finishing"),
        ] } });
      lines.push({ icon: "trophy", text: near.storyLeft == null ? t("{name}: you said you're near the end.", { name: game.name })
        : t("{name}: {left}.", { name: game.name, left: t(line.split(" · ")[0]).toLowerCase() }) });
    }
    // Your PC needs
    const healthRows = rows.map((row) => ({ id: row.id, title: row.title, detail: row.detail, state: row.state, fixLabel: row.fix?.label ?? null,
      altLabel: row.alt?.label ?? null }));
    const { needs } = pcNeeds(healthRows, drives, hidden);
    if (checked) {
      const card = pcCard(needs);
      cards.push({ id: "pc", label: t("Your PC needs"), icon: card.ok ? "check" : "bolt", value: t(card.value), detail: t(card.detail), tone: card.ok ? "ok" : "warn",
        run: openPc,
        sheet: { title: t("Your PC needs"), context: t(card.value), rows: [
          { id: "open", label: t("What your PC needs"), sub: t(pcPromise(needs)), icon: SHEET_ICONS.list, chevron: true, run: openPc }, // 4.0.0 (tour 5)
          { id: "check", label: t("Check again"), sub: t("Every check, now"), icon: SHEET_ICONS.refresh, run: () => { void checkHealth(); } },
          ...(needs.length ? [{ ...notThisRow(needs.map(pcKey).join("|"), "pc needs"),
            run: () => { for (const need of needs) notThis(pcKey(need), "pc needs"); } }] : []),
        ] } });
      if (needs.length) lines.push({ icon: "warn", tone: "warn", text: needs.length === 1 ? t("{what}: {detail}.", { what: needs[0].title, detail: needs[0].detail.charAt(0).toLowerCase() + needs[0].detail.slice(1) })
        : needs.length === 2 ? t("{what}, and one more thing for the PC.", { what: needs[0].title })
        : t("{what}, and {n} more things for the PC.", { what: needs[0].title, n: needs.length - 1 }) });
    }
    return { cards, lines, needs };
  }, [watching, known, hidden, playable, tick, saidNear, rows, checked, drives]); // eslint-disable-line react-hooks/exhaustive-deps
  // One line per showing of Today, counts and kinds only.
  const signature = `${result.cards.map((card) => card.id).join(",")}:${result.needs.length}`;
  useEffect(() => { if (active) log(`${result.cards.length ? result.cards.map((card) => card.id).join(", ") : "no new cards"} (${result.needs.length} PC needs)`); },
    [active, signature]); // eslint-disable-line react-hooks/exhaustive-deps
  return result;
}

// ---- What your PC needs (A on the card) ------------------------------------------------------------------------------

const when = (at: number) => new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(at);

export function PcNeedsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const rows = useHealth((state) => state.rows);
  const hidden = useEternal("jarvisNotThis");
  const listing = useBackups((state) => state.listing);
  const [controllers, setControllers] = useState<string[] | null>(null);
  const [drives, setDrives] = useState<InstalledDrive[]>(drivesKept?.drives ?? []);
  useEffect(() => {
    if (!open || !isTauri) return;
    let live = true;
    void api.connectedControllers().then((list) => { if (live) setControllers(list.map((pad) => pad.name).filter(Boolean)); }, () => {});
    void api.installedDrives().then((list) => { drivesKept = { at: Date.now(), drives: list }; if (live) setDrives(list); }, () => {});
    if (!useBackups.getState().listing) void import("../system/backup").then(({ refreshBackups }) => refreshBackups());
    return () => { live = false; };
  }, [open]);
  const { needs, fine } = pcNeeds(rows.map((row) => ({ id: row.id, title: row.title, detail: row.detail, state: row.state, fixLabel: row.fix?.label ?? null,
    altLabel: row.alt?.label ?? null })), drives, hidden);
  // Core 4.0.0 (tour 5): a fix that asks for a second press (a download, a program opening over Core) asks here too.
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => { if (!open) setArmed(null); }, [open]);
  const fix = (need: PcNeed, which: "fix" | "alt" = "fix") => {
    const row = rows.find((item) => item.id === need.id);
    const chosen = which === "alt" ? row?.alt : row?.fix;
    const key = `${need.id}:${which}`;
    if (chosen?.confirm && armed !== key) { setArmed(key); return; }
    setArmed(null);
    log(`${which === "alt" ? "second button" : "fix"} pressed (${need.id.startsWith("drive:") ? "drive" : need.id})`);
    if (row && chosen) return void runFix(row, which);
    if (need.id.startsWith("drive:")) return openAsterSettings("library");
    openHealthPage();
  };
  const sections: SheetSection[] = [];
  const label = (need: PcNeed, which: "fix" | "alt", text: string) => {
    const row = rows.find((item) => item.id === need.id);
    const confirm = which === "alt" ? row?.alt?.confirm : row?.fix?.confirm;
    return armed === `${need.id}:${which}` && confirm ? confirm : text;
  };
  if (needs.length) sections.push({ rows: needs.flatMap((need): SheetRow[] => [{ id: need.id, label: need.title, sub: need.detail,
    value: need.fixLabel ? label(need, "fix", need.fixLabel) : t(need.id.startsWith("drive:") ? "Look" : "Open"),
    icon: need.severity === "bad" ? SHEET_ICONS.shield : SHEET_ICONS.download, run: () => { fix(need); } },
    ...(need.altLabel ? [{ id: `${need.id}:alt`, label: need.altLabel, sub: need.title, value: label(need, "alt", need.altLabel),
      icon: SHEET_ICONS.close, run: () => { fix(need, "alt"); } } satisfies SheetRow] : [])]) });
  const good: SheetRow[] = [
    ...fine.map((item): SheetRow => ({ id: item.id, label: item.title, value: item.detail, disabled: true, run: () => {} })),
    ...(listing?.points.length ? [{ id: "backups", label: t("Backups"), value: when(listing.points[0].at * 1000), disabled: true, run: () => {} }] : []), // N1388: seconds
    ...(controllers?.length ? [{ id: "pads", label: t("Controllers"), value: controllers.slice(0, 3).join(", "), disabled: true, run: () => {} }] : []),
  ];
  if (good.length) sections.push({ title: t("All good"), rows: good });
  const note = !rows.length ? t("Core hasn't checked the PC yet. It does a minute and a half after it starts.") : !needs.length ? t("Nothing needs you, sir.") : undefined;
  return <OptionsSheet open={open} title={t("What your PC needs")} context={t(pcPromise(needs))} sections={sections} note={note} onClose={onClose} />;
}
