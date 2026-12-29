// Core 3.4.0 (his 3.3.0 tour 18, "tabs doesnt change look, just what is searched"; board M34Search, signed off 27 Dec):
// every Search tab looks like what it finds. Games: tall covers as in the Library, the console or "Installed" on the cover
// and one line under it. Watch: posters. Music: square covers, the song then who it's by. Store: wide art with the price
// first and any sale in green. Settings, Apps and Jarvis stay rows and answers. All shows the best few of each in its own
// shape. Every shape is a focus stop with the same ring and short line as the rest of Search.
import { Img } from "../../components/Img";
import { t } from "../../i18n";
import { isCatalog } from "../../store";
import type { Game } from "../../types";
import { playedAgo } from "./emptyRules";
import { searchBadge, searchLine } from "./shapeRules";
import type { Found } from "./sources";
import { CoveredArt } from "../adult/Covered"; // Core 3.5.0 (drawing 61): a covered adult game keeps its place without its picture
import { COVERED_TITLE } from "../adult/adultRules";

/** Core 3.5.0: the covered stand-in Search draws in Cover and Hide (adult.ts coveredGame): no art, the covered title. */
export function isVeiled(game: { name: string; art: Game["art"] }): boolean {
  return game.name === COVERED_TITLE && !game.art.cover.length && !game.art.hero.length && !game.art.icon.length;
}

type GameFound = Extract<Found, { game: Game }>;
type Pick = { focused: boolean; onPick: () => void; small?: boolean };

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
const AGO = () => ({ minutes: t("Played {n} min ago"), hours: t("Played {n} h ago"), yesterday: t("Played yesterday"), days: t("Played {n} days ago") });

/** Games: a tall cover (262 x 393 at 1080p), the badge on it, the name inside its foot, one line under it. */
export function CoverTile({ found, focused, onPick, small }: Pick & { found: GameFound }) {
  const game = found.game;
  const badge = searchBadge({ platform: game.emulationPlatform ?? null, installed: !!game.installed, romm: game.id.startsWith("romm:"),
    pass: isCatalog(game), owned: found.group === "store" && !!found.owned }, { installed: t("Installed"), owned: t("Owned"), pass: "Game Pass" });
  const line = searchLine({ lastPlayed: game.lastPlayed ?? null, playtimeMinutes: game.playtimeMinutes ?? null, installed: !!game.installed,
    romm: game.id.startsWith("romm:"), emulated: !!game.emulationPlatform, now: Date.now() },
    { ago: (at) => playedAgo(at, Date.now(), AGO()), hours: t("{n} h"), server: t("On your server"), pc: t("On this PC"), notInstalled: t("Not installed") });
  const covers = game.art.cover.length ? game.art.cover : game.art.hero;
  return <button type="button" data-sk={found.key} className={`core-sx-cover${small ? " is-small" : ""}${focused ? " is-focused" : ""}`} onClick={onPick}>
    <span className="core-sx-cover-art">
      {isVeiled(game) ? <CoveredArt small /> : <Img srcs={covers} lazy className="core-sx-img" fallback={<span className="core-gt-initials">{initials(game.name)}</span>} />}
      {badge && <span className="core-sx-badge">{badge}</span>}
      <span className="core-sx-cover-name">{game.name}</span>
    </span>
    {line && <span className="core-sx-under">{line}</span>}
  </button>;
}

/** Watch: a poster (262 x 393), its own logo when it has one, else the name. */
export function PosterTile({ found, focused, onPick, small }: Pick & { found: Extract<Found, { group: "watch" }> }) {
  const meta = found.meta;
  return <button type="button" data-sk={found.key} className={`core-sx-cover is-poster${small ? " is-small" : ""}${focused ? " is-focused" : ""}`} onClick={onPick}>
    <span className="core-sx-cover-art">
      {meta.poster ? <Img srcs={[meta.poster]} lazy className="core-sx-img" fallback={<span className="core-gt-initials">{initials(meta.name)}</span>} />
        : <span className="core-gt-initials">{initials(meta.name)}</span>}
      {!meta.poster && <span className="core-sx-cover-name">{meta.name}</span>}
    </span>
    <span className="core-sx-under">{found.detail || meta.name}</span>
  </button>;
}

/** Music: a square cover (320 x 320), the song, then who it's by. */
export function SquareTile({ found, focused, onPick, small }: Pick & { found: Extract<Found, { group: "music" }> }) {
  return <button type="button" data-sk={found.key} className={`core-sx-square${small ? " is-small" : ""}${focused ? " is-focused" : ""}`} onClick={onPick}>
    <span className="core-sx-square-art">{found.art ? <Img srcs={[found.art]} lazy className="core-sx-img" fallback={<span className="core-gt-initials">{initials(found.title)}</span>} />
      : <span className="core-gt-initials">{initials(found.title)}</span>}</span>
    <span className="core-sx-square-title">{found.title}</span>
    <span className="core-sx-square-sub">{found.detail}</span>
  </button>;
}

/** Store: wide art (552 x 300), the name and the store under it, the price first on the right, any sale in green. */
export function PriceCard({ found, focused, onPick, small }: Pick & { found: GameFound }) {
  const game = found.game;
  const wide = game.art.hero.length ? game.art.hero : game.art.cover;
  const store = found.detail.split(" · ")[0] || found.detail;
  const sale = found.owned ? null : game.discount && game.discount > 0 ? t("{n}% off", { n: Math.round(game.discount) }) : null;
  return <button type="button" data-sk={found.key} className={`core-sx-price${small ? " is-small" : ""}${focused ? " is-focused" : ""}`} onClick={onPick}>
    <span className="core-sx-price-art"><Img srcs={wide} lazy className="core-sx-img" fallback={<span className="core-gt-initials">{initials(game.name)}</span>} /></span>
    <span className="core-sx-price-text">
      <span className="core-sx-price-name">{game.name}</span>
      <span className="core-sx-price-store">{store}</span>
    </span>
    <span className="core-sx-price-value">
      <b>{found.owned ? t("Owned") : game.price || ""}</b>
      {sale && <i>{sale}</i>}
    </span>
  </button>;
}

/** Games › "Not in your library": a short row with wide art, the name and "$19.99 on Steam". */
export function StoreRow({ found, focused, onPick }: Pick & { found: GameFound }) {
  const game = found.game;
  const store = found.detail.split(" · ")[0] || found.detail;
  const line = game.price ? (game.discount ? t("{price}, {n}% off", { price: game.price, n: Math.round(game.discount) }) : t("{price} on {store}", { price: game.price, store })) : store;
  return <button type="button" data-sk={found.key} className={`core-sx-row${focused ? " is-focused" : ""}`} onClick={onPick}>
    <span className="core-sx-row-art"><Img srcs={game.art.hero.length ? game.art.hero : game.art.cover} lazy className="core-sx-img"
      fallback={<span className="core-gt-initials">{initials(game.name)}</span>} /></span>
    <span className="core-sx-row-text"><span className="core-sx-row-name">{game.name}</span><span className="core-sx-row-sub">{line}</span></span>
  </button>;
}
