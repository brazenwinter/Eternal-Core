// Core 3.4.0 (drawing 7, board M33Workshop; motion M34Motion3 "Workshop items"): Steam Workshop items in Forge › Installed,
// as a second list under "Your mods": "From Steam Workshop · 9, kept by Steam". To look at only. Steam owns that folder, and
// anything Core changed there Steam would put back, so there are no switches: A opens the item's Workshop page in Steam,
// X offers its page, what it changes (its own description) and its folder size. When a Forge mod and a Workshop item bring
// the same file, Core says so and leaves the choice to him and Steam. Games with no Workshop items don't show the list.
// ForgePage.tsx adds these rows with a few lines; this file holds the rest.
import { useEffect, useState, type CSSProperties } from "react";
import { api } from "../../api";
import { t } from "../../i18n";
import type { Game } from "../../types";
import { SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { workshopItems, workshopOpen, type Workshop, type WorkshopItem } from "./api";
import { sizeText } from "./rules";
import "./newgames.css";

const EMPTY: Workshop = { items: [], clashes: [] };

/** The game's Workshop items (Steam games only), read when Forge opens and again when it asks. */
export function useWorkshop(game: Game, forgeGame: string | null | undefined, ask = 0): Workshop {
  const appid = game.source === "steam" ? (game.steamAppId ?? Number(game.sourceId)) : 0;
  const [found, setFound] = useState<Workshop>(EMPTY);
  useEffect(() => {
    if (!(appid > 0)) { setFound(EMPTY); return; }
    let live = true;
    void workshopItems(appid, forgeGame).then((list) => { if (live) setFound(list); })
      .catch((error) => api.log("info", `[core:newgames] workshop list for ${game.name} not read: ${String(error)}`));
    return () => { live = false; };
  }, [appid, forgeGame, ask, game.name]);
  return found;
}

const when = (seconds: number) => {
  if (!seconds) return "";
  const days = Math.floor((Date.now() / 1000 - seconds) / 86_400);
  if (days < 1) return t("updated today");
  if (days < 7) return t("updated {day}", { day: new Date(seconds * 1000).toLocaleDateString(undefined, { weekday: "long" }) });
  return "";
};

/** One Workshop row in Forge's list, with the section's heading before the first. */
export function WorkshopRow({ item, focused, first, count, index, clash }: { item: WorkshopItem; focused: boolean; first: boolean; count: number; index: number; clash: boolean }) {
  return <>
    {first && <div className="core-forge-sec core-forge-sec-row core-ng-ws-sec"><span>{t("From Steam Workshop")}</span><span>{t("{n}, kept by Steam", { n: count })}</span></div>}
    <div className={`core-forge-row core-ng-ws-row${focused ? " is-focused" : ""}`} data-core-pip-avoid={focused ? "" : undefined} style={{ "--ng-i": Math.min(index, 8) } as CSSProperties}>
      <span className="core-forge-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="17" cy="7" r="3" /><circle cx="7" cy="16" r="3" /><path d="m9.5 14.5 5-5" /></svg></span>
      <div className="core-forge-row-text"><div className="core-forge-ell">{item.title}</div>
        <div className="core-forge-meta">{[sizeText(item.size), when(item.updated)].filter(Boolean).join(" · ")}</div></div>
      {clash ? <span className="core-forge-badge is-amber">{t("Same file as a mod")}</span> : <span className="core-forge-badge is-grey core-ng-ws-badge">{t("Steam")}</span>}
    </div>
  </>;
}

/** The right-hand card for a focused Workshop item. */
export function WorkshopCard({ item, clashes }: { item: WorkshopItem; clashes: Workshop["clashes"] }) {
  const mine = clashes.filter((clash) => clash.item === item.title);
  return <>
    <div className="core-forge-card-head"><div className="core-forge-art">{item.title.slice(0, 3).toUpperCase()}</div>
      <div><h3>{item.title}</h3><span className="core-forge-meta">{t("Steam Workshop")} · {sizeText(item.size)}</span></div></div>
    {item.description && <p className="core-forge-note is-lead">{item.description}</p>}
    <p className="core-forge-note">{t("Steam keeps it up to date and in order")}</p>
    {mine.map((clash) => <p key={clash.mod} className="core-forge-note is-warn">
      {t("{mod} (Forge) and {item} (Workshop) both come with the same file. Core can't say which wins.", { mod: clash.mod, item: item.title })}</p>)}
  </>;
}

/** X on a Workshop item: look, or open it in Steam. No switches here. */
export function workshopSheetRows(item: WorkshopItem, fail: (error: unknown) => void, show: (text: string) => void): SheetRow[] {
  return [
    { id: "ws-page", label: t("Open its Workshop page"), sub: t("Unsubscribe or rate it there"), icon: SHEET_ICONS.external, run: () => void workshopOpen(item.id).catch(fail) },
    { id: "ws-what", label: t("What it changes"), sub: t("From its own description"), icon: SHEET_ICONS.list,
      run: () => { show(item.description || t("It doesn't say.")); } },
    { id: "ws-size", label: t("Show its folder size"), sub: t("In Steam's own folder"), icon: SHEET_ICONS.folder, value: sizeText(item.size), run: () => "stay" as const },
  ];
}

export { workshopOpen };
