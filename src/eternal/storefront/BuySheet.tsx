// Buy (Core 1.3.0, reworked in 1.4.0 and 2.1.0). Core 2.1.0 (board T20Store, Vonn's store choice of 21 Dec): the
// sheet opens on one row, the cheapest official way to buy (an official shop's Steam key, or Steam itself), with its
// price and a big "Buy at <shop>" that A presses straight away. Y (or the row under it) opens More ways to buy: the
// other official shops, Steam, and one "Compare key sites" row that opens the game's page on gg.deals, with
// gg.deals' small credit on that row only (and its lowest key price when its key is set). Prices come from
// CheapShark (Core 2.3.0: IsThereAnyDeal's sign-ups are paused until 2027, so Core no longer asks for its key; a key
// already stored still works and then comes first). Nothing else on the sheet: no sources, no fine print.
// Each way opens the seller's own page, where Vonn pays (src-tauri/src/eternal/buy.rs). After a shop's window
// closes, Core offers "Activate this key?" from the clipboard and opens Steam's own page with the key filled
// in. Mounted once by CoreViews. Core 3.2.0 (B2, board Tour31Shop): the key goes into Steam's field by script (never the page's
// address), only its last four characters show here, and a refused key gets a plain reason on Steam's page (store_window.rs).
// Core 2.5.0 (the 2.4.0 tour, board T24StoreGame): Steam's row opens Steam's page in Core's own store window (never Big
// Picture) and says what really happens: "Pay on Steam's page. Core adds it and starts the download." A free game reads
// Get and opens the same window at Steam's Add to library. The "Also on" line is gone (the page's stat row has the
// prices); the sources line moved here, small, at the sheet's foot. The Activate prompt adds "Type the key", for a key
// that was never copied (a pad on a TV rarely copies anything). A DLC or a bundle is bought the same way (useBuy's extra).
import { useEffect, useState } from "react";
import { TextPrompt } from "../../components/TextPrompt";
import { createPortal } from "react-dom";
import { api } from "../../api";
import { Glyph } from "../../components/Glyph";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { toast } from "../../store";
import {
  activateOnSteam, buyAtShop, buyOnSteam, capsuleArt, currencySign, isFree, officialOffers, priceAmount, shownName, sourcesLine, useBuy, useStorePrices,
  wasOf, watchBuyReturns, type Offer,
} from "./data";
import { KEY_STEP, STEAM_GET_LINE, STEAM_SHEET_LINE, maskKey } from "./storeRules";
import { watchSteamQuiet } from "../devices/steamQuiet"; // Core 3.2.0: Steam's quiet-restart and shop-check notices
import { watchFreeGameReminders } from "./Exclusives";
import "./storefront.css";

// 2.4.0 (2.3.0 tour, his Q4 and his 21 Dec "no contact" call): no key is asked for here any more; Compare key sites opens
// gg.deals' own page for the game. A gg.deals key already stored still shows its lowest key price on that row.
type MoreRow = { kind: "offer"; offer: Offer } | { kind: "keys"; offer: Offer | null };

function FocusLine() {
  return <span className="core-store-line" aria-hidden="true" />;
}

const OUT = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>;

export function CoreBuy({ active }: { active: boolean }) {
  useEffect(() => { watchBuyReturns(); watchFreeGameReminders(); watchSteamQuiet(); }, []);
  const game = useBuy((s) => s.game);
  const activate = useBuy((s) => s.activate);
  if (game) return <BuySheet key={game.id} active={active} />;
  if (activate) return <ActivatePrompt key={activate.id} active={active} />;
  return null;
}

/** An amount written like a sample price ("$19.99" → "$1.60"; "19,99€" → "1,60€"). */
function moneyLike(sample: string, amount: number): string {
  const sign = currencySign(sample);
  const comma = /\d,\d{2}(?!\d)/.test(sample);
  const number = amount.toFixed(2).replace(".", comma ? "," : ".");
  return /^\s*\d/.test(sample) ? `${number}${sign}` : `${sign}${number}`;
}

/** "$1.60 less than Steam", when both prices are in the same currency and the shop is cheaper. */
function lessThanSteam(offer: Offer, steam: Offer | null): string | null {
  if (!steam || offer.source === "steam" || offer.amount == null || steam.amount == null) return null;
  if (currencySign(offer.price) !== currencySign(steam.price) || offer.source === "cheapshark" && currencySign(steam.price) !== "$") return null;
  const saved = steam.amount - offer.amount;
  return saved >= 0.01 ? t("{amount} less than Steam", { amount: moneyLike(offer.price, saved) }) : null;
}

function BuySheet({ active }: { active: boolean }) {
  const game = useBuy((s) => s.game)!;
  const appid = game.steamAppId!;
  const prices = useStorePrices((s) => s.prices[appid]);
  const loading = useStorePrices((s) => !!s.loading[appid]);
  const [more, setMore] = useState(false);
  const [mainAt, setMainAt] = useState(0);
  const [moreAt, setMoreAt] = useState(0);

  const free = isFree(game);
  const steamFallback: Offer | null = free ? { shop: "Steam", price: "Free", amount: 0, source: "steam" }
    : game.price ? { shop: "Steam", price: game.price, amount: priceAmount(game.price), was: wasOf(game), cut: game.discount ?? 0, source: "steam" } : null;
  // A free game (Core 2.5.0): only Steam's Add to library, never "no store has a price".
  // A bundle (2.5.0, the DLC page's "All DLC"): the shops' prices are the game's, so only Steam's own page sells it.
  const bundle = useBuy((s) => !!s.extra.package);
  const offers = free ? [steamFallback!] : bundle ? (steamFallback ? [steamFallback] : []) : officialOffers(prices, steamFallback);
  const steam = offers.find((offer) => offer.source === "steam") ?? null;
  const main = offers[0] ?? null;
  const reading = loading && !prices;
  const moreRows: MoreRow[] = [
    // In the order they're drawn: the official shops, then Steam, then key sites.
    ...offers.slice(1).filter((offer) => offer.source !== "steam").map((offer): MoreRow => ({ kind: "offer", offer })),
    ...offers.slice(1).filter((offer) => offer.source === "steam").map((offer): MoreRow => ({ kind: "offer", offer })),
    { kind: "keys", offer: prices?.keys ?? null },
  ];
  const others = offers.length - (offers.length ? 1 : 0) + 1; // the other official ways, and Compare key sites
  const official = moreRows.filter((row) => row.kind === "offer" && row.offer.source !== "steam");
  const steamRow = moreRows.find((row) => row.kind === "offer" && row.offer.source === "steam");
  const mainRows = main ? (free ? 1 : 2) : 1; // the Buy button (when there's a price), then More ways to buy (never for a free game)
  const mainFocus = Math.min(mainAt, mainRows - 1);
  const onMore = !free && mainFocus === mainRows - 1 && !(main && mainFocus === 0);
  const moreFocus = Math.min(moreAt, moreRows.length - 1);

  const close = () => useBuy.setState({ game: null, extra: {} });
  const sources = free || bundle ? null : sourcesLine(prices);
  const buy = (offer: Offer) => {
    if (offer.source === "steam") void buyOnSteam(game);
    else void buyAtShop(game, "store", offer.shop, offer.price, offer.cut); // 3.4.0: its price on Core's top line; 4.0.0: its cut
  };
  const chooseMore = (n: number) => {
    const row = moreRows[n];
    if (!row) return;
    if (row.kind === "keys") return void buyAtShop(game, "keys");
    buy(row.offer);
  };
  useInput((action) => {
    if (more) {
      switch (action) {
        case "b": case "y": return setMore(false);
        case "a": return chooseMore(moreFocus);
        case "up": return moreFocus > 0 ? setMoreAt(moreFocus - 1) : "edge";
        case "down": return moreFocus < moreRows.length - 1 ? setMoreAt(moreFocus + 1) : "edge";
        default: return action === "left" || action === "right" ? "edge" : undefined;
      }
    }
    switch (action) {
      case "b": return close();
      case "y": return free ? "edge" : setMore(true);
      case "a": return main && mainFocus === 0 ? buy(main) : setMore(true);
      case "up": return mainFocus > 0 ? setMainAt(mainFocus - 1) : "edge";
      case "down": return mainFocus < mainRows - 1 ? setMainAt(mainFocus + 1) : "edge";
      default: return action === "left" || action === "right" ? "edge" : undefined;
    }
  }, Layer.modal, active);
  const hints: Hint[] = more
    ? [["a", "Choose"], ["b", "Back"]]
    : free ? [["a", "Get"], ["b", "Back"]]
    : main ? [["a", mainFocus === 0 ? "Buy" : "More ways"], ["y", "More ways"], ["b", "Back"]] : [["y", "More ways"], ["b", "Back"]];
  useHints(hints, Layer.modal, active);

  const name = shownName(game.name);
  const head = <div className="core-buy-top">
    <Img srcs={capsuleArt(game)} className="core-buy-art" fallback={<span className="core-buy-art" />} />
    <div className="core-buy-titles">
      <h2>{free ? t("Get {game}", { game: name }) : t("Buy {game}", { game: name })}</h2>
      <div className="core-buy-quiet">{more ? t("More ways to buy") : free ? t("Free on Steam") : main ? t("Cheapest right now") : reading ? t("Reading prices…") : t("No store has a price for it right now")}</div>
    </div>
  </div>;

  if (more) {
    const row = (entry: MoreRow, n: number) => {
      const focused = n === moreFocus;
      const pick = () => (focused ? chooseMore(n) : setMoreAt(n));
      if (entry.kind === "keys") {
        return <div key="keys" className={`core-buy-row${focused ? " is-focused" : ""}`} role="link" onClick={pick}>
          <div className="core-buy-row-text">
            <div className="core-buy-row-name">{t("Compare key sites")}</div>
            <div className="core-buy-row-sub">{t("Key-shop prices by GG.deals")}</div>
          </div>
          <span className="core-buy-row-side">
            {entry.offer && <span className="core-buy-row-price">{t("from {price}", { price: entry.offer.price })}</span>}
            <span className="core-buy-row-out">{t("Opens gg.deals")}{OUT}</span>
          </span>
          {focused && <FocusLine />}
        </div>;
      }
      const offer = entry.offer;
      const sub = offer.source === "steam" ? t("Opens Steam's page in Core") : offer.source === "cheapshark" && steam && currencySign(steam.price) !== "$"
        ? t("Steam key · official · US dollars") : t("Steam key · official");
      return <div key={offer.shop} className={`core-buy-row${focused ? " is-focused" : ""}`} role="button" onClick={pick}>
        <div className="core-buy-row-text"><div className="core-buy-row-name">{offer.shop}</div><div className="core-buy-row-sub">{sub}</div></div>
        <span className="core-buy-row-price">{offer.was && <span className="core-buy-was">{offer.was}</span>}{offer.price}</span>
        {focused && <FocusLine />}
      </div>;
    };
    const indexOf = (entry: MoreRow) => moreRows.indexOf(entry);
    return createPortal(<>
      <div className="core-buy-dim" aria-hidden="true" onClick={close} />
      <div className="core-buy is-sheet" role="dialog" aria-modal="true" aria-label={t("More ways to buy")}>
        {head}
        {official.length > 0 && <div className="core-buy-group"><span>{t("Official stores")}</span><span>{t("Steam keys")}</span></div>}
        {official.map((entry) => row(entry, indexOf(entry)))}
        {steamRow && <><div className="core-buy-group"><span>Steam</span><span>{t("Steam's page, in Core")}</span></div>{row(steamRow, indexOf(steamRow))}</>}
        <div className="core-buy-group"><span>{t("Key sites")}</span><span>{t("compared on gg.deals")}</span></div>
        {moreRows.filter((entry) => entry.kind === "keys").map((entry) => row(entry, indexOf(entry)))}
        {sources && <div className="core-buy-sources">{sources}</div>}
      </div>
    </>, document.body);
  }

  const less = main ? lessThanSteam(main, steam) : null;
  return createPortal(<>
    <div className="core-buy-dim" aria-hidden="true" onClick={close} />
    <div className="core-buy is-sheet" role="dialog" aria-modal="true" aria-label={t("Buy")}>
      {head}
      {main && <div className="core-buy-best">
        <div className="core-buy-best-line">
          <span className="core-buy-best-shop">{main.shop}</span>
          <span className="core-buy-best-price">{main.was && <span className="core-buy-was">{main.was}</span>}{main.price}</span>
        </div>
        <div className="core-buy-best-line is-sub">
          <span>{main.source === "steam" ? t("Opens Steam's page in Core") : t("Steam key · official store")}</span>
          {less && <span className="core-buy-quiet">{less}</span>}
        </div>
        <div className="core-buy-quiet">{main.source === "steam" ? t(free ? STEAM_GET_LINE : STEAM_SHEET_LINE) : t("Then Core helps you add the key to Steam.")}</div>
        <button type="button" className={`core-buy-go${mainFocus === 0 ? " is-focused" : ""}`} onClick={() => (mainFocus === 0 ? buy(main) : setMainAt(0))}>
          {main.source === "steam" ? (free ? t("Get on Steam") : t("Buy on Steam")) : t("Buy at {shop}", { shop: main.shop })}
          {mainFocus === 0 && <FocusLine />}
        </button>
      </div>}
{!free &&       <div className={`core-buy-row is-more${onMore ? " is-focused" : ""}`} role="button"
        onClick={() => (mainFocus === mainRows - 1 ? setMore(true) : setMainAt(mainRows - 1))}>
        <div className="core-buy-row-name">{t("More ways to buy")}</div>
        <span className="core-buy-row-side core-buy-quiet">{others}{" · "}<Glyph b="y" size={0.85} /></span>
        {onMore && <FocusLine />}
      </div>}
      {sources && <div className="core-buy-sources">{sources}</div>}
    </div>
  </>, document.body);
}

/** A Steam key as shops print them: five groups of five (or three), letters and digits. */
const KEY_SHAPE = /\b([A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}(?:-[A-Z0-9]{5}-[A-Z0-9]{5})?)\b/;

function ActivatePrompt({ active }: { active: boolean }) {
  const game = useBuy((s) => s.activate)!;
  const [at, setAt] = useState(0);
  // The key from the clipboard, held only while this prompt is up: never kept, never logged.
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void api.readClipboard().then((text) => {
      const found = KEY_SHAPE.exec(text.toUpperCase())?.[1] ?? null;
      if (live) setKey(found);
    }).catch(() => {});
    return () => { live = false; };
  }, []);
  // Core 3.2.0 (B2, board Tour31Shop): every group dotted out but the last four characters.
  const masked = key ? maskKey(key) : null;
  // Core 2.5.0: a key typed with Core's keyboard, for one that was never copied. Held only while the prompt is up.
  const [typing, setTyping] = useState(false);
  const close = () => { setKey(null); useBuy.setState({ activate: null }); };
  const activate = (value: string | null = key) => { setKey(null); void activateOnSteam(game, value); };
  const typed = (value: string | null) => {
    setTyping(false);
    const plain = (value ?? "").toUpperCase().replace(/[^A-Z0-9-]/g, "");
    // Typed without its dashes: put them back every five.
    const shaped = /^[A-Z0-9]{15}([A-Z0-9]{10})?$/.test(plain) ? plain.match(/.{5}/g)!.join("-") : plain;
    const found = value ? KEY_SHAPE.exec(shaped)?.[1] ?? null : null;
    if (value && !found) { toast(t("That doesn't look like a Steam key."), "warn"); return; }
    if (found) activate(found);
  };
  // The buttons, left to right: Activate (or Open Activate a product), Type the key, Not now.
  const buttons = [
    { id: "activate", label: masked ? t(KEY_STEP.go) : t("Open Activate a product"), run: () => activate() },
    { id: "type", label: t("Type the key"), run: () => setTyping(true) },
    { id: "close", label: t("Not now"), run: close },
  ];
  const focus = Math.min(at, buttons.length - 1);
  useInput((action) => {
    switch (action) {
      case "b": return close();
      case "a": return buttons[focus].run();
      case "left": return focus > 0 ? setAt(focus - 1) : "edge";
      case "right": return focus < buttons.length - 1 ? setAt(focus + 1) : "edge";
      default: return action === "up" || action === "down" ? "edge" : undefined;
    }
  }, Layer.modal, active && !typing);
  useHints([["a", "Select"], ["b", "Not now"]], Layer.modal, active && !typing);
  return createPortal(<>
    <div className="core-buy-dim" aria-hidden="true" onClick={close} />
    <div className="core-buy is-small" role="dialog" aria-modal="true" aria-label={t("Activate a product")}>
      <div className="core-buy-head">
        <div className="core-store-muted">{game.name}</div>
        <h2>{masked ? t(KEY_STEP.title) : t(KEY_STEP.noKeyTitle)}</h2>
      </div>
      {masked && <div className="core-buy-key" aria-label={t("Key ending {last}", { last: masked.slice(-4) })}>{masked}</div>}
      <p className="core-buy-sub">{masked ? t(KEY_STEP.line) : t(KEY_STEP.noKeyLine)}</p>
      <div className="core-buy-buttons">
        {buttons.map((button, n) => <button key={button.id} type="button" className={`core-buy-button${n === focus ? " is-focused" : ""}`}
          onClick={() => (n === focus ? button.run() : setAt(n))}>
          {button.label}{n === focus && <FocusLine />}
        </button>)}
      </div>
      {masked && <p className="core-buy-quiet core-buy-key-note">{t(KEY_STEP.found)}</p>}
    </div>
    {typing && <TextPrompt title={t("Steam key")} hint={t("Five groups of letters and numbers, like AAAAA-BBBBB-CCCCC")} initial=""
      maxLength={40} inputPriority={Layer.modal + 5} onDone={typed} />}
  </>, document.body);
}
