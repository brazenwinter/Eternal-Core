// A Steam store game's page (Aster's Details) in Core 1.3.0: the buttons Buy · from <cheapest>, Wishlist and DLC.
// Hooked into views/Details.tsx (marked `Core:`).
// Core 2.5.0 (the 2.4.0 tour, board T24StoreGame): the Prices box is gone. Its figures join the page's stat row, drawn like
// an owned game's ("$19.99 Steam | $14.49 Cheapest, Fanatical | $9.99 Lowest ever | 11 h To beat", five at most; the
// cheapest only when it beats Steam; DLC only when there is some). A free game says Get. DLC opens Core's own DLC page
// (game/DlcPage.tsx) instead of Steam. The sources line moved to the Buy sheet's foot.
import { useEffect, type ReactNode } from "react";
import { t } from "../../i18n";
import { errorText } from "../../i18n";
import { isStoreItem, toast } from "../../store";
import type { Game } from "../../types";
import { BAG_ICON } from "../../components/Glyph";
import { Stat } from "../../components/Stat";
import { openSteamStorePage, WISHLIST_ICON } from "../storeActions";
import { useCoreSecrets } from "../coreApi";
import { useHltb } from "../hltb";
import { useWishlistIds } from "../wishlist";
import { openCoreGamePage } from "../game/pages";
import { cheapest, loadDlc, loadPrices, openBuy, useStorePrices } from "./data";
import { storeActionFor, storeStatCells } from "./storeRules";
import "./storefront.css";

const DLC_ICON = <><path d="M12 3v4M12 17v4M3 12h4M17 12h4" /><circle cx="12" cy="12" r="4.5" /></>;

/** A Steam game the store sells (not one in the library): Core's Buy, Wishlist and DLC, and the price stats. The merge's
 *  test (storeRoute.test.mjs) holds Aster's game page to this. */
export const isSteamStoreGame = (game: Game | null | undefined): boolean => !!game && isStoreItem(game) && game.source === "steam" && !!game.steamAppId;

/** Loads the page's prices and DLC, and redraws the page when they come (for the Buy button's price). */
export function useStorePage(game: Game | null | undefined) {
  const steamGame = game && isSteamStoreGame(game) ? game : null;
  const keys = useCoreSecrets((s) => s.set.filter((name) => name === "itad-key" || name === "ggdeals-key").join());
  useEffect(() => {
    if (!steamGame) return;
    void loadPrices(steamGame, true);
    void loadDlc(steamGame);
  }, [steamGame?.id, keys]); // eslint-disable-line react-hooks/exhaustive-deps
  useStorePrices((s) => (steamGame ? s.prices[steamGame.steamAppId!]?.at ?? 0 : 0));
  useStorePrices((s) => (steamGame ? s.dlc[steamGame.steamAppId!]?.count ?? -1 : -1));
  useWishlistIds((s) => s.at);
}

type PageAction = { id: string; label: string; icon: ReactNode; primary?: boolean; run: () => void };

/** The store game's buttons: Buy (Get when free) opens the Buy sheet; Wishlist Steam's page in Core; DLC Core's DLC page. */
export function coreStoreActions(game: Game): PageAction[] {
  const appid = game.steamAppId!;
  const { prices, dlc } = useStorePrices.getState();
  const low = cheapest(prices[appid]);
  const get = storeActionFor(game) === "get";
  const wished = useWishlistIds.getState().at ? useWishlistIds.getState().ids.has(appid) : !!game.tags?.includes("wishlist");
  const actions: PageAction[] = [
    { id: "store", label: get ? t("Get") : low ? t("Buy · from {price}", { price: low.price }) : t("Buy"), primary: true, icon: BAG_ICON, run: () => openBuy(game) },
    { id: "wishlist", label: wished ? t("On wishlist") : t("Wishlist"), icon: WISHLIST_ICON,
      run: () => void openSteamStorePage(appid, true).catch((e) => toast(errorText(e), "warn")) },
  ];
  const count = dlc[appid]?.count ?? 0;
  if (count > 0) actions.push({ id: "dlc", label: t("DLC"), icon: DLC_ICON, run: () => openCoreGamePage("dlc", game) });
  return actions;
}

/** The store game's figures in the page's own stat row (no Prices box). */
export function CoreStoreStats({ game, userScore }: { game: Game; userScore?: number | null }) {
  const appid = game.steamAppId;
  const prices = useStorePrices((s) => (appid ? s.prices[appid] : undefined));
  const dlc = useStorePrices((s) => (appid ? s.dlc[appid] : undefined));
  const hltb = useHltb(game);
  const steam = prices?.steam ?? (game.price && game.price !== "Free" ? { price: game.price, amount: null, cut: game.discount ?? 0 } : null);
  const store = prices?.stores[0] ?? null;
  const cells = storeStatCells({
    free: game.price === "Free",
    steam: steam ? { price: steam.price, amount: steam.amount ?? null, cut: steam.cut } : null,
    cheapest: store ? { price: store.price, amount: store.amount, shop: store.shop } : null,
    lowest: prices?.lowest ?? null,
    dlc: dlc?.count ?? 0,
    hours: hltb?.main ?? null,
    userScore: userScore ?? null,
  });
  return <>{cells.map((cell) => <Stat key={cell.label} value={cell.value} label={t(cell.label)} />)}</>;
}
