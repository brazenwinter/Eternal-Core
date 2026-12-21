// Buy (Core 1.3.0, reworked in 1.4.0 from the signed-off Buy board, T13Buy): three ways to buy a Steam store game,
// each with its price in crimson, in Vonn's words: "Cheapest • <shop>" (an official shop that sells Steam keys),
// "Steam" (Big Picture's store; Core comes back when you leave it) and "Key Site • <site>" (the cheapest key site
// on gg.deals' page, with Core's fee estimate). Each opens the seller's own page, where Vonn pays
// (src-tauri/src/eternal/buy.rs). A missing price key gets a row that opens the keyboard right here. After a key
// site's or the cheapest store's window closes, Core offers "Activate key ····-XXXX?" from the clipboard and opens
// Steam's own page with the key filled in. Mounted once by CoreViews.
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api } from "../../api";
import { useHints, type Hint } from "../../components/Hints";
import { TextPrompt } from "../../components/TextPrompt";
import { errorText, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { toast } from "../../store";
import { saveCoreSecret, useCoreSecrets, type CoreSecret } from "../coreApi";
import { activateOnSteam, buyAtShop, buyOnSteam, loadPrices, sourcesLine, useBuy, useStorePrices, watchBuyReturns, type Offer } from "./data";
import "./storefront.css";

/** Where Key Site goes when gg.deals names no site (src-tauri/src/eternal/keyshops.rs DEFAULT_KEY_SITE). */
const DEFAULT_KEY_SITE = "Instant Gaming";

type Choice = { id: "store" | "steam" | "keys"; name: string; sub: string; offer: Offer | null; missing: string; alt?: string | null; under?: string | null };
type KeyRow = { id: CoreSecret; name: string; sub: string };
type Row = { kind: "choice"; choice: Choice } | { kind: "key"; key: KeyRow };

function FocusLine() {
  return <span className="core-store-line" aria-hidden="true" />;
}

const KEY_ICON = <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <circle cx="8" cy="15" r="4" /><path d="m11 12 9-9M17 6l3 3M14.5 8.5l2 2" /></svg>;
const CHEVRON = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>;

export function CoreBuy({ active }: { active: boolean }) {
  useEffect(() => { watchBuyReturns(); }, []);
  const game = useBuy((s) => s.game);
  const activate = useBuy((s) => s.activate);
  if (game) return <BuySheet key={game.id} active={active} />;
  if (activate) return <ActivatePrompt key={activate.id} active={active} />;
  return null;
}

/** "Humble $24.49 · Fanatical $24.99" */
const shopsLine = (list: { shop: string; price: string }[] | undefined) => list?.length ? list.map((entry) => `${entry.shop} ${entry.price}`).join(" · ") : null;

function BuySheet({ active }: { active: boolean }) {
  const game = useBuy((s) => s.game)!;
  const appid = game.steamAppId!;
  const prices = useStorePrices((s) => s.prices[appid]);
  const loading = useStorePrices((s) => !!s.loading[appid]);
  const secrets = useCoreSecrets((s) => s.set);
  const itad = secrets.includes("itad-key"), gg = secrets.includes("ggdeals-key");
  const [prompt, setPrompt] = useState<KeyRow | null>(null);

  const steamOffer: Offer | null = prices?.steam ?? (game.price && game.price !== "Free" ? { shop: "Steam", price: game.price, amount: null, source: "steam" } : null);
  const store = prices?.store ?? null;
  const keys = prices?.keys ?? null;
  const reading = loading || !!prices?.reading;
  const keyShop = keys && keys.shop !== "gg.deals" ? keys.shop : null;
  const alsoStores = shopsLine(store?.others);
  const alsoKeys = shopsLine(keys?.others);
  const choices: Choice[] = [
    {
      id: "store",
      name: store ? t("Cheapest • {shop}", { shop: store.shop }) : t("Cheapest"),
      sub: t("An official Steam key. {shop}'s page opens in Edge, signed in where Edge is; you pay there and the key goes into Steam.", { shop: store?.shop ?? "" }),
      offer: store,
      // Core 2.0.0: CheapShark stands in when no IsThereAnyDeal key is set, so no key is needed here.
      missing: reading ? t("Reading prices…") : t("No official store that sells Steam keys has it right now."),
      alt: alsoStores ? t("Also official: {shops}", { shops: alsoStores }) : null,
    },
    {
      id: "steam",
      name: "Steam",
      sub: t("Steam's own checkout. When you finish or back out, you land back in Core, not in Steam."),
      offer: steamOffer,
      missing: t("Steam has no price for it here."),
    },
    {
      id: "keys",
      name: keyShop ? t("Key Site • {site}", { site: keyShop }) : t("Key Site"),
      sub: keyShop ? t("A Steam key from a reseller. The total adds the site's service and card fees.")
        : prices?.reading ? t("Checking each key site and its fees on gg.deals…")
        // gg.deals' page couldn't be read: its lowest key price only, and a key site's own search (never gg.deals).
        : t("gg.deals' lowest key price. {site}'s search opens; its own price may differ.", { site: DEFAULT_KEY_SITE }),
      offer: keys,
      missing: !gg ? t("Add a gg.deals key below to see key sites.") : reading ? t("Reading prices…") : t("No key site sells it right now."),
      alt: alsoKeys ? t("{shops}, fees included", { shops: alsoKeys }) : null,
      under: keys?.fees ? t("incl. {fees} fees", { fees: keys.fees }) : null,
    },
  ];
  const keyRows: KeyRow[] = [
    ...(!gg ? [{ id: "ggdeals-key" as const, name: t("Add gg.deals key"), sub: t("Type it in here. A free key from gg.deals' API page; it's kept in Windows' Credential Manager.") }] : []),
    // Core 2.0.0: no IsThereAnyDeal prompt once gg.deals' key is set (CheapShark covers the official shops).
    ...(!itad && !gg ? [{ id: "itad-key" as const, name: t("Add IsThereAnyDeal key"), sub: t("Type it in here. A free key from isthereanydeal.com, under Apps.") }] : []),
  ];
  const rows: Row[] = [...choices.map((choice): Row => ({ kind: "choice", choice })), ...keyRows.map((key): Row => ({ kind: "key", key }))];
  const usable = rows.map((row, n) => (row.kind === "key" || row.choice.offer ? n : -1)).filter((n) => n >= 0);
  const amountAt = (n: number) => { const row = rows[n]; return row.kind === "choice" ? row.choice.offer?.amount ?? Infinity : Infinity; };
  const cheapestAt = usable.filter((n) => rows[n].kind === "choice").sort((a, b) => amountAt(a) - amountAt(b))[0];
  const [focus, setFocus] = useState<number | null>(null);
  const at = focus != null && usable.includes(focus) ? focus : cheapestAt ?? usable[0] ?? 1;
  const focused = rows[at];

  const close = () => useBuy.setState({ game: null });
  const choose = (n: number) => {
    const row = rows[n];
    if (!row) return;
    if (row.kind === "key") return setPrompt(row.key);
    const { choice } = row;
    if (!choice.offer) return;
    if (choice.id === "steam") void buyOnSteam(game);
    else void buyAtShop(game, choice.id, choice.offer.shop);
  };
  const saveKey = async (row: KeyRow, value: string | null) => {
    setPrompt(null);
    if (!value?.trim()) return;
    try {
      await saveCoreSecret(row.id, value.trim());
      void loadPrices(game, true);
    } catch (error) {
      toast(errorText(error), "warn");
    }
  };
  useInput((action) => {
    switch (action) {
      case "b": return close();
      case "a": return choose(at);
      case "up": case "down": {
        const i = usable.indexOf(at);
        const next = usable[i + (action === "up" ? -1 : 1)];
        return next === undefined ? "edge" : setFocus(next);
      }
      default: return action === "left" || action === "right" ? "edge" : undefined;
    }
  }, Layer.modal, active && !prompt);
  const hints: Hint[] = focused?.kind === "key" ? [["a", "Add key"], ["b", "Back"]] : usable.length ? [["a", "Choose"], ["b", "Back"]] : [["b", "Back"]];
  useHints(hints, Layer.modal, active && !prompt);

  if (prompt) {
    const title = prompt.id === "ggdeals-key" ? t("gg.deals API key") : t("IsThereAnyDeal API key");
    return <TextPrompt title={title} hint={t("It's kept in Windows' Credential Manager. Core never shows it again.")} initial="" masked
      onDone={(value) => void saveKey(prompt, value)} />;
  }

  const line = sourcesLine(prices);
  const fees = keyShop ? t("Key-site fees are estimates; the site shows the final total before you pay.") : null;
  const dollars = prices?.store?.source === "cheapshark" ? t("CheapShark's prices are in US dollars.") : null;
  return createPortal(<>
    <div className="core-buy-dim" aria-hidden="true" onClick={close} />
    <div className="core-buy" role="dialog" aria-modal="true" aria-label={t("Buy")}>
      <div className="core-buy-head">
        <div className="core-store-muted">{t("Buy")}</div>
        <h2>{game.name}</h2>
      </div>
      {rows.map((row, n) => {
        const isFocused = n === at && usable.includes(n);
        if (row.kind === "key") {
          return <div key={row.key.id} className={`core-buy-option is-key${isFocused ? " is-focused" : ""}`} role="button"
            onClick={() => (isFocused ? choose(n) : setFocus(n))}>
            <span className="core-buy-key-icon">{KEY_ICON}</span>
            <div>
              <div className="core-buy-key-name">{row.key.name}</div>
              <div className="core-buy-key-sub">{row.key.sub}</div>
            </div>
            <span className="core-buy-key-add">{t("Add")}{CHEVRON}</span>
            {isFocused && <FocusLine />}
          </div>;
        }
        const { choice } = row;
        const sub: ReactNode = choice.offer ? choice.sub : choice.missing;
        return <div key={choice.id} className={`core-buy-option${isFocused ? " is-focused" : ""}${choice.offer ? "" : " is-missing"}`}
          role="button" aria-disabled={!choice.offer} onClick={() => (isFocused ? choose(n) : choice.offer && setFocus(n))}>
          <span className="core-buy-num">{n + 1}</span>
          <div>
            <div className="core-buy-name">{choice.name}</div>
            <div className="core-buy-sub">{sub}</div>
            {choice.offer && choice.alt && <div className="core-buy-alt">{choice.alt}</div>}
          </div>
          <div>
            <div className="core-buy-price">{choice.offer?.price ?? "—"}</div>
            {choice.offer && choice.under && <div className="core-buy-under">{choice.under}</div>}
          </div>
          {isFocused && <FocusLine />}
        </div>;
      })}
      <div className="core-buy-foot">{[line, dollars, fees, t("You pay on the store's own page; Core never sees your card.")].filter(Boolean).join(" ")}</div>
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
  const masked = key ? `····-${key.replace(/-/g, "").slice(-4)}` : null;
  const close = () => { setKey(null); useBuy.setState({ activate: null }); };
  const activate = () => { const value = key; setKey(null); void activateOnSteam(game, value); };
  useInput((action) => {
    switch (action) {
      case "b": return close();
      case "a": return at === 0 ? activate() : close();
      case "left": case "right": return setAt(action === "left" ? 0 : 1);
      default: return action === "up" || action === "down" ? "edge" : undefined;
    }
  }, Layer.modal, active);
  useHints([["a", "Select"], ["b", "Not now"]], Layer.modal, active);
  return createPortal(<>
    <div className="core-buy-dim" aria-hidden="true" onClick={close} />
    <div className="core-buy is-small" role="dialog" aria-modal="true" aria-label={t("Activate a product")}>
      <div className="core-buy-head">
        <div className="core-store-muted">{game.name}</div>
        <h2>{masked ? t("Activate key {key}?", { key: masked }) : t("Got a key? Steam can take it from here.")}</h2>
      </div>
      <p className="core-buy-sub">{masked
        ? t("Steam's Activate a product opens with the key filled in. Tick Steam's agreement and press Continue; the game joins your library.")
        : t("Steam's Activate a product adds a key you bought to your library. Copy the key, or type it there.")}</p>
      <div className="core-buy-buttons">
        <button type="button" className={`core-buy-button${at === 0 ? " is-focused" : ""}`} onClick={activate}>
          {masked ? t("Activate") : t("Open Activate a product")}{at === 0 && <FocusLine />}
        </button>
        <button type="button" className={`core-buy-button${at === 1 ? " is-focused" : ""}`} onClick={close}>
          {t("Not now")}{at === 1 && <FocusLine />}
        </button>
      </div>
    </div>
  </>, document.body);
}
