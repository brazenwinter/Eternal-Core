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
import { useEffect, useState } from "react";
import { isTauri } from "../../api";
import { PanelList, PanelRowAction, type PanelRow } from "../../components/PanelList";
import { AsterLoader } from "../../components/AsterLoader";
import { errorText, locale, t } from "../../i18n";
import { toast, useStore } from "../../store";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { loadDlc, openBuy, useBuy, useStorePrices } from "../storefront/data";

type Dlc = { appid: number; name: string; price: string | null; art: string; owned: boolean; enabled: boolean;
  /** 2.2.0: comes with the edition the player owns. */ included?: boolean;
  /** 2.2.0: Steam counts it as owned, so its switch works (an edition's pass may not be). */ switchable?: boolean };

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

export function DlcPage({ game, onClose }: { game: Game; onClose: () => void }) {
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

  const flip = async (dlc: Dlc) => {
    if (busy !== null) return;
    setBusy(dlc.appid);
    const enabled = !dlc.enabled;
    const state = await core<string>("steam_dlc_switch", { appid, dlc: dlc.appid, enabled }).catch(() => "unreachable");
    setBusy(null);
    if (state === "ok") {
      setList((current) => current && { ...current, dlc: current.dlc.map((entry) => entry.appid === dlc.appid ? { ...entry, enabled } : entry) });
      say(enabled ? "on" : "off", dlcName(dlc));
    } else say(state === "dialog" ? "dialog" : "failed", dlcName(dlc));
  };

  const known = list?.steam === "ok";
  const owned = known ? list!.dlc.filter((dlc) => dlc.owned) : [];
  const others = list ? list.dlc.filter((dlc) => !known || !dlc.owned) : [];
  const ownedRows: PanelRow[] = owned.map((dlc, index) => {
    const switchable = dlc.switchable !== false;
    const state = busy === dlc.appid ? t("Asking Steam…") : dlc.enabled ? t("On: installed with the game") : t("Off: not on this PC");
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
  const bundleRows: PanelRow[] = bundle?.package && (!known || owned.length < (list?.dlc.length ?? 0)) ? [{
    id: `bundle-${bundle.package}`, label: bundle.name, sectionTitle: t("Bundles"),
    detail: [bundle.price, bundle.cut ? `−${bundle.cut}%` : null, t("the game and every DLC")].filter(Boolean).join(" · "),
    value: <>{bundle.price && <span className="core-dlc-price">{bundle.price}</span>}<PanelRowAction label={t("Buy")} /></>,
    run: () => openBuy({ ...asStoreGame({ appid, name: bundle.name, price: bundle.price ?? null, art: `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/capsule_184x69.jpg`, owned: false, enabled: false }) },
      { package: bundle.package, parent: appid }),
  }] : [];
  const rows = [...bundleRows, ...ownedRows, ...otherRows];
  const note = error ? error
    : !list ? null
    : list.steam === "off" && !store ? t("Turn on Let Core run Steam updates (Settings › Library › Steam) to see what you own and switch it here.")
    : list.steam === "unreachable" && !store ? t("Steam isn't answering just now, so what you own isn't marked. Restarting Steam usually helps.")
    : !rows.length ? t("{name} has no DLC on Steam.", { name: live.name }) : null;

  return <PanelList game={live} title={t("DLC")} rows={rows} active={!buying} themedScroll onClose={onClose}>
    {(!list && !error) && <p role="status" className="aster-panel-heading" aria-label={t("Loading…")}><AsterLoader decorative delay={200} /></p>}
    {note && <p role="status" className="aster-panel-heading">{note}</p>}
  </PanelList>;
}
