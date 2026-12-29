// Core 1.4.0: a game's DLC, in its options (board T13Dlc, signed off 20 Dec; Vonn: "a DLC section in a game's
// Properties to install and uninstall owned DLC, and unowned DLC shown too").
// Owned DLC: one switch each, through Steam's own switch over Core's Steam connection, so Steam's window stays
// hidden; if Steam doesn't take it, only Steam's small DLC dialog opens (src-tauri/src/eternal/steam_dlc.rs).
// Not owned: listed with Steam's price in crimson, and A opens the same three-way Buy as the Store.
// 2.2.0 (2.1.0 tour, Marvel Tōkon Ultimate Edition): content that comes with the player's edition reads "Included with
// your edition" (no Buy), owned DLC with no store name stays ("Included content"), and upgrades already had are gone.
// 2.5.0 (2.4.0 tour, "Dlc button just opens steam"): the store page's DLC button opens this page too, for games he doesn't
// own. A bundle with every DLC ("All DLC", on sale) comes first; owned DLC is marked; A on one opens Buy for that DLC,
// which goes through Core's own store window, and once Steam lists it as owned its switch turns on (afterBuy.ts). The
// list is read again when the store window closes.
// 3.3.0 (board T25Dlc, approved 24 Dec): "DLC for four stores on one page": GOG, Epic and Xbox games too, from Aster's lists
// (gameLanguages.ts). An owned add-on installs from its row through the download queue; it can't be taken off alone, so it has
// no switch; one he doesn't own opens its page in the store. Steam's switches and Buy are unchanged; with direct Steam
// downloads on, Core fetches a Steam add-on itself. The rules are in dlcRules.ts.
import { useEffect, useRef, useState } from "react";
import { api, isTauri } from "../../api";
import { PanelList, PanelRowAction, type PanelRow } from "../../components/PanelList";
import { AsterLoader } from "../../components/AsterLoader";
import { installGameDlc, prefetchGameExtras, useGameDlcs, type GameDlc } from "../../gameLanguages";
import { errorText, locale, t } from "../../i18n";
import { toast, useStore } from "../../store";
import type { Game } from "../../types";
import { installLabel, SOURCE_NAME } from "../../util";
import { core } from "../coreApi";
import { directUsual, useDirectStores } from "../devices/directStores";
import { useDownloadLine } from "../downloads/queue";
import { useResume } from "../resume/api";
import { buyOnXbox, loadDlc, openBuy, useBuy, useStorePrices } from "../storefront/data";
import { addOnDoes, comesTogether, knowsAccount, othersOf, ownedOf, withDirect, type SteamDlc as Dlc } from "./dlcRules";

const dlcName = (dlc: Dlc) => dlc.name.trim() || t("Included content");
type DlcList = { steam: "ok" | "off" | "unreachable"; canSwitch: boolean; dlc: Dlc[] };

const toggle = (on: boolean) => <span aria-hidden="true" className={`switch${on ? " on" : ""}`}><span /></span>;
const country = () => (locale().split("-")[1] ?? navigator.language.split("-")[1] ?? "US").toUpperCase();

/** The DLC as a store game, so the Buy sheet can price it like any Steam item. */
function asStoreGame(dlc: Dlc): Game {
  return {
    id: `steam:${dlc.appid}`, source: "steam", sourceId: String(dlc.appid), steamAppId: dlc.appid, name: dlc.name,
    art: { cover: [dlc.art], squareCover: [], hero: [], logo: [], icon: [] },
    playtimeMinutes: 0, favorite: false, hidden: false, installed: false, sizeBytes: null, tags: ["store"],
    ...(dlc.price ? { price: dlc.price } : {}),
  } as Game;
}

const SWITCHED = {
  on: ["{name} is on. Steam brings it down with the game.", "Turned on {name}."],
  off: ["{name} is off and leaves this PC. You still own it.", "Turned off {name}. It's still yours."],
  dialog: ["Steam wanted to do that one itself: its DLC window is open.", "Over to Steam's small DLC window for this one."],
  failed: ["Steam didn't answer about {name}. Try again in a moment."],
} as const;
const turns: Record<string, number> = {};
const say = (kind: keyof typeof SWITCHED, name: string) => {
  const lines = SWITCHED[kind];
  const index = (turns[kind] = ((turns[kind] ?? -1) + 1) % lines.length);
  toast(t(lines[index], { name }), kind === "failed" ? "warn" : "info");
};

const CHECK = <svg className="core-dlc-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;
const art = (src: string | null | undefined) => src ? <img className="core-dlc-art" src={src} alt="" loading="lazy" /> : <span className="core-dlc-art" aria-hidden="true" />;

/** 3.3.0: what keeps the game's add-ons from being installed right now, and the ones just asked for, with their progress. */
function useAddOnInstall(game: Game, ended: () => void) {
  const install = useStore((state) => state.installs[game.id]);
  const inLine = useDownloadLine((state) => state.line.some((row) => row.id === game.id));
  const running = useStore((state) => state.running.some((entry) => entry.id === game.id));
  const suspended = useResume((state) => state.suspended.some((entry) => entry.id === game.id));
  const [asked, setAsked] = useState<readonly string[]>([]);
  const working = !!install && (install.state === "pending" || install.state === "downloading" || install.state === "installing");
  const was = useRef(false);
  useEffect(() => {
    // It ended, well or not: the list says what is here now.
    if (was.current && !working) { setAsked([]); ended(); }
    was.current = working;
  }, [working]); // eslint-disable-line react-hooks/exhaustive-deps
  const why = running || suspended ? t("Close {game} first, also in Quick Resume", { game: game.name })
    : working || inLine ? t("Waits for its download to finish") : null;
  const progress = (id: string) => asked.includes(id) ? install && working ? installLabel(install) : t("Waiting to install…") : null;
  const start = async (ids: readonly string[], list: GameDlc[], failed?: () => void) => {
    setAsked(ids);
    try { await installGameDlc(game, list.filter((dlc) => ids.includes(dlc.id))); } catch (error) {
      setAsked([]);
      if (failed) failed(); else toast(errorText(error), "warn", "installs", game.id);
    }
  };
  return { why, progress, start, meter: working && install.total > 0 ? Math.min(100, 100 * install.downloaded / install.total) : undefined };
}

export function DlcPage({ game, onClose }: { game: Game; onClose: () => void }) {
  return game.source === "steam" ? <SteamDlcPage game={game} onClose={onClose} /> : <StoreDlcPage game={game} onClose={onClose} />;
}

/** 3.3.0: a GOG, Epic or Xbox game's add-ons, as Aster lists them. */
function StoreDlcPage({ game, onClose }: { game: Game; onClose: () => void }) {
  const live = useStore((state) => state.games.find((entry) => entry.id === game.id)) ?? game;
  const list = useGameDlcs(live);
  const installs = useAddOnInstall(live, () => prefetchGameExtras(live));
  const store = SOURCE_NAME[live.source];
  // An empty list is "not known yet" and "none" alike: the loader gives way after a while.
  const [waited, setWaited] = useState(false);
  useEffect(() => { const timer = window.setTimeout(() => setWaited(true), 8_000); return () => window.clearTimeout(timer); }, []);
  const owned = ownedOf(list), others = othersOf(list);
  const together = comesTogether(live.source, list);
  const missing = owned.filter((dlc) => !dlc.installed).map((dlc) => dlc.id);
  const shop = (dlc: GameDlc) => {
    const opened = live.source === "xbox" ? buyOnXbox(dlc.id) : api.openUrl(dlc.storeUrl!);
    void opened.catch((error) => toast(errorText(error), "warn"));
  };
  const rows: PanelRow[] = [
    ...owned.map((dlc, index): PanelRow => {
      const does = addOnDoes(live.source, dlc, installs.why !== null);
      const under = installs.progress(dlc.id);
      return {
        id: `owned-${dlc.id}`, label: dlc.title, sectionTitle: index === 0 ? t("Owned") : undefined, leading: art(dlc.art),
        detail: dlc.installed ? t("Installed") : under ?? [t("Not on this PC"), installs.why ?? (together ? t("comes with the others you own") : null)].filter(Boolean).join(" · "),
        meter: under ? installs.meter : undefined,
        ...(does === "install" ? { value: <PanelRowAction label={t("Install")} />, hint: "Install", run: () => void installs.start(live.source === "gog" ? missing : [dlc.id], list) }
          : { value: dlc.installed ? CHECK : undefined, readOnly: true }),
      };
    }),
    ...others.map((dlc, index): PanelRow => {
      const does = addOnDoes(live.source, dlc, false);
      return {
        id: `store-${dlc.id}`, label: dlc.title, sectionTitle: index === 0 ? t("Not owned") : undefined, leading: art(dlc.art),
        detail: dlc.owned === null ? t("Asking the Microsoft Store…") : does ? t("Its page on {store}", { store }) : t("Not for sale on its own"),
        ...(does === "shop" ? { value: <PanelRowAction label={t("Buy")} />, hint: "Buy", run: () => shop(dlc) } : { readOnly: true }),
      };
    }),
  ];
  const note = list.length ? [store, others.some((dlc) => dlc.owned === null) ? null : t("{n} of {total} owned", { n: owned.length, total: list.length })].filter(Boolean).join(" · ")
    : waited ? t("{store} lists no DLC for {name}.", { store, name: live.name }) : null;
  return <PanelList game={live} title={t("DLC")} rows={rows} themedScroll onClose={onClose}>
    {!list.length && !waited && <p role="status" className="aster-panel-heading" aria-label={t("Loading…")}><AsterLoader decorative delay={200} /></p>}
    {note && <p role="status" className="aster-panel-heading">{note}</p>}
  </PanelList>;
}

function SteamDlcPage({ game, onClose }: { game: Game; onClose: () => void }) {
  const live = useStore((state) => state.games.find((entry) => entry.id === game.id)) ?? game;
  const appid = live.steamAppId ?? Number(live.sourceId);
  const buying = useBuy((state) => !!state.game || !!state.activate);
  const [list, setList] = useState<DlcList | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<number | null>(null);

  const [reads, setReads] = useState(0);
  const store = live.tags?.includes("store") === true;
  const bundle = useStorePrices((state) => state.dlc[appid]?.allDlc ?? null);
  useEffect(() => { void loadDlc(live); }, [appid]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let active = true;
    void core<DlcList>("steam_dlc_list", { appid, country: country() })
      .then((value) => { if (active) setList(value); }, (reason) => { if (active) setError(errorText(reason)); });
    return () => { active = false; };
  }, [appid, reads]);
  // A DLC bought in Core's store window: read the list again when the window closes, and once more a little later.
  useEffect(() => {
    if (!isTauri) return;
    let stop: (() => void) | undefined;
    let live = true;
    const timers: number[] = [];
    void import("@tauri-apps/api/event").then(({ listen }) => listen("core-store-window-closed", () => {
      setReads((n) => n + 1);
      timers.push(window.setTimeout(() => setReads((n) => n + 1), 15_000));
    })).then((unlisten) => { if (live) stop = unlisten; else unlisten(); });
    return () => { live = false; stop?.(); timers.forEach((timer) => window.clearTimeout(timer)); };
  }, []);

  // 3.3.0: with direct Steam downloads on, Core knows what he owns without Steam's window, and fetches one itself.
  const direct = useDirectStores((state) => directUsual(state.steam)) && live.installed;
  const mine = useGameDlcs(direct ? live : null);
  const installs = useAddOnInstall(live, () => { prefetchGameExtras(live); setReads((n) => n + 1); });
  const missing = (dlc: Dlc) => mine.find((entry) => entry.id === String(dlc.appid) && entry.owned && !entry.installed);

  const flip = async (dlc: Dlc) => {
    if (busy !== null) return;
    // Core 3.4.0 (code check N0399): a DLC Core is already fetching isn't also switched on through Steam.
    if (installs.progress(String(dlc.appid))) return;
    if (!dlc.enabled && direct && missing(dlc) && !installs.why) {
      // It can't be fetched directly (not signed in, say): Steam's own switch, as before.
      return installs.start([String(dlc.appid)], mine, dlc.direct ? undefined : () => void bySteam(dlc));
    }
    return bySteam(dlc);
  };
  const bySteam = async (dlc: Dlc) => {
    setBusy(dlc.appid);
    const enabled = !dlc.enabled;
    const state = await core<string>("steam_dlc_switch", { appid, dlc: dlc.appid, enabled }).catch(() => "unreachable");
    setBusy(null);
    if (state === "ok") {
      setList((current) => current && { ...current, dlc: current.dlc.map((entry) => entry.appid === dlc.appid ? { ...entry, enabled } : entry) });
      say(enabled ? "on" : "off", dlcName(dlc));
    } else say(state === "dialog" ? "dialog" : "failed", dlcName(dlc));
  };

  const steamKnows = list?.steam === "ok";
  const all = !list ? [] : steamKnows || !direct || !mine.length ? list.dlc : withDirect(list.dlc, mine);
  const marked = steamKnows || direct && mine.length > 0; // some are known to be his
  const known = steamKnows || direct && knowsAccount(mine); // and the rest known not to be
  const owned = marked ? all.filter((dlc) => dlc.owned) : [];
  const others = marked ? all.filter((dlc) => !dlc.owned) : all;
  const ownedRows: PanelRow[] = owned.map((dlc, index) => {
    const switchable = dlc.switchable !== false;
    const under = installs.progress(String(dlc.appid));
    if (dlc.direct) return {
      id: `owned-${dlc.appid}`, label: dlcName(dlc), sectionTitle: index === 0 ? t("Owned") : undefined, leading: art(dlc.art),
      detail: dlc.enabled ? t("Installed") : under ?? [t("Not on this PC"), installs.why ?? t("Goes in once Steam is free")].join(" · "), meter: under ? installs.meter : undefined,
      ...(dlc.enabled || installs.why || under ? { value: dlc.enabled ? CHECK : undefined, readOnly: true }
        : { value: <PanelRowAction label={t("Install")} />, hint: "Install", run: () => void flip(dlc) }),
    };
    const state = under ? under : busy === dlc.appid ? t("Asking Steam…") : dlc.enabled ? t("On: installed with the game") : t("Off: not on this PC");
    return {
      id: `owned-${dlc.appid}`, label: dlcName(dlc), sectionTitle: index === 0 ? t("Owned") : undefined,
      leading: <img className="core-dlc-art" src={dlc.art} alt="" loading="lazy" />,
      detail: !switchable ? t("Included with your edition") : dlc.included ? `${t("Included with your edition")} · ${state}` : state,
      ...(switchable ? { checked: dlc.enabled, value: toggle(dlc.enabled), run: () => void flip(dlc) } : { readOnly: true }),
    };
  });
  const otherRows: PanelRow[] = others.map((dlc, index) => ({
    id: `store-${dlc.appid}`, label: dlcName(dlc), sectionTitle: index === 0 ? (known ? t("Not owned") : t("DLC")) : undefined,
    leading: <img className="core-dlc-art" src={dlc.art} alt="" loading="lazy" />,
    detail: dlc.price ? t("Steam {price}", { price: dlc.price }) : t("Not for sale on its own"),
    value: <>{dlc.price && <span className="core-dlc-price">{dlc.price}</span>}<PanelRowAction label={t("Buy")} /></>,
    disabled: !dlc.price, run: () => openBuy(asStoreGame(dlc), { parent: appid }),
  }));
  // 2.5.0: bundles first: a package on sale with the game and every DLC (only offered to someone without all of it).
  const bundleRows: PanelRow[] = bundle?.package && (!known || owned.length < all.length) ? [{
    id: `bundle-${bundle.package}`, label: bundle.name, sectionTitle: t("Bundles"),
    detail: [bundle.price, bundle.cut ? `−${bundle.cut}%` : null, t("the game and every DLC")].filter(Boolean).join(" · "),
    value: <>{bundle.price && <span className="core-dlc-price">{bundle.price}</span>}<PanelRowAction label={t("Buy")} /></>,
    run: () => openBuy({ ...asStoreGame({ appid, name: bundle.name, price: bundle.price ?? null, art: `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/capsule_184x69.jpg`, owned: false, enabled: false }) },
      { package: bundle.package, parent: appid }),
  }] : [];
  const rows = [...bundleRows, ...ownedRows, ...otherRows];
  const note = error ? error
    : !list ? null
    : known && !steamKnows ? null
    : list.steam === "off" && !store ? t("Turn on Let Core run Steam updates (Settings › Library › Steam) to see what you own and switch it here.")
    : list.steam === "unreachable" && !store ? t("Steam isn't answering just now, so what you own isn't marked. Restarting Steam usually helps.")
    : !rows.length ? t("{name} has no DLC on Steam.", { name: live.name }) : null;

  return <PanelList game={live} title={t("DLC")} rows={rows} active={!buying} themedScroll onClose={onClose}>
    {(!list && !error) && <p role="status" className="aster-panel-heading" aria-label={t("Loading…")}><AsterLoader decorative delay={200} /></p>}
    {note && <p role="status" className="aster-panel-heading">{note}</p>}
  </PanelList>;
}
