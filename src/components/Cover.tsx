import { comingLabel } from "../eternal/store";
import { coveredTitle, useCovered } from "../eternal/adult/adult"; // Core 3.5.0
import { CoveredArt } from "../eternal/adult/Covered";
import { useCoreFamily } from "../eternal/family";

import { useRommInstall } from "../eternal/romm/rommLibrary";
import { useSourceInstall } from "../eternal/home/rail";
import { isTool } from "../eternal/utilities"; // Core: one rule for tools
import { CoreInstallMark } from "../eternal/game/installMark"; // Core 2.0.0: the install mark and download ring
import { useCoreMarks } from "../eternal/shell/marks";
import "../eternal/aster13/aster13.css"; // Core 3.5.0 (drawing 52): the update mark's landing
import { SuspendedBadge } from "../eternal/game/suspendedBadge"; // Core 2.5.0: Suspended, not Playing, in Quick Resume
import { coreNoteArtRatio, useCoreBoxArt } from "../eternal/game/boxArt"; // Core: box art option 2; 2.4.0 the art's own shape
import { SteamFamily } from "./SteamFamily";
import { memo, useRef, useState } from "react";
import { isGame, isPassTitle, useStore } from "../store";
import { t } from "../i18n";
import type { Game } from "../types";
import { installBarPercent, placeholderHue } from "../util";
import { BAG_ICON, DOWNLOAD, SourceIcon } from "./Glyph";
import { Img } from "./Img";
import { CoverTag } from "./CoverTag";
import { AsterIcon } from "./AsterIcon";
import { useGameUpdate } from "../storeUpdates";
import { artEdge, isScalableArt, thumbSrc } from "../artLoader";
import { gogPortraitSources, isUninstalledGog, knownGogPortrait, useGogCover } from "../gogCover";

// A legacy 2:3 crop isn't an original console box. The separate square slot
// is a display image, however, and includes manually chosen review PNGs.
export const legacyReviewCrop = (source: string) =>
  /(?:^|[\\/])review_[a-f0-9]{64}-cover-\d+(?:-\d+)?\.png$/i.test(source);

export function emulationCoverSources(game: Game, square: boolean): string[] {
  return (square ? game.art.squareCover ?? [] : game.art.cover).filter(source => !legacyReviewCrop(source));
}

export function pcCoverSources(game: Game, square: boolean, portrait?: string) {
  const squareArt = game.art.squareCover ?? [];
  if (square && squareArt.length) return [...squareArt, ...game.art.cover];
  if (square) portrait = undefined;
  // A portrait comes only for a GOG game still showing GOG's banner, installed or not (gogCover.ts).
  if (portrait || (isUninstalledGog(game) && squareArt.length)) {
    return [...new Set([...(portrait ? gogPortraitSources(portrait) : []), ...game.art.cover, ...squareArt])];
  }
  return game.art.cover;
}

/** The first picture of a game's tile: a file on this PC, or a web address. */
export function coverPath(game: Game, square: boolean, allowOriginal = false): string | undefined {
  if (game.emulationPlatform) return emulationCoverSources(game, square)[0]
    ?? (square && allowOriginal ? emulationCoverSources(game, false)[0] : undefined);
  const portrait = !square && knownGogPortrait(game);
  return pcCoverSources(game, square, portrait || undefined)[0] ?? game.art.squareCover?.[0];
}

/**
 * The picture a game's tile asks for first, for grids that decode the rows ahead of time. `edge`:
 * the size the grid asks its tiles for (Cover's `artEdge`), when it isn't the usual one.
 */
export function coverPreloadSrc(game: Game, square: boolean, edge = 0, allowOriginal = false) {
  const first = coverPath(game, square, allowOriginal);
  return first && isScalableArt(first) ? thumbSrc(first, edge || artEdge.cover(), !square && !game.emulationPlatform && game.source !== "custom") : first ?? "";
}

export function CoverPlaceholder({ game }: { game: Pick<Game, "name"> }) {
  const hue = placeholderHue(game.name);
  return (
    <div className="cover-placeholder" data-initial={game.name.trim()[0]?.toUpperCase()} style={{ "--h1": hue, "--h2": (hue + 42) % 360 } as React.CSSProperties}>
      <span>{game.name}</span>
    </div>
  );
}

const SQUARE_FILL_TOLERANCE = .025;
const EMULATION_FILL_RATIO = 1.06;

function FittedCoverArt({ sources, game, lazy, edge, aspect, emulation }: {
  sources: string[]; game: Game; lazy?: boolean; edge?: number; aspect: number; emulation: boolean;
}) {
  const [dimensions, setDimensions] = useState<{ src: string; ratio: number }>();
  const difference = dimensions ? Math.max(dimensions.ratio / aspect, aspect / dimensions.ratio) : 1;
  // Near-matching boxes need at most a 6% adjustment on one axis. Source pixels and printed console
  // strips stay in view. For very different boxes, extend the art behind it with the existing fill.
  const flush = emulation && !!dimensions && difference <= EMULATION_FILL_RATIO;
  // Andrea, 14 Dec: a vertical cover in a vertical tile fills it, as every other PC cover does: no blurred
  // strips above and below. Only a horizontal picture is shown whole over its own blur.
  const cropped = !emulation && aspect < 1 && !(dimensions && dimensions.ratio >= 1);
  const fill = dimensions && !cropped && (emulation ? !flush : difference > 1 / (1 - SQUARE_FILL_TOLERANCE))
    ? dimensions.src : undefined;
  return <>
    {fill && <img className="cover-image-fill" src={fill} decoding="async" alt="" draggable={false} aria-hidden="true" />}
    <Img srcs={sources} className={"cover-img cover-img-fitted" + (flush ? " is-flush" : "") + (cropped ? " is-cropped" : "")} lazy={lazy} cacheLocalCover tilePreview storePortrait={!emulation && aspect < 1} edge={edge}
      showLoading fallback={<CoverPlaceholder game={game} />}
      onLoad={(src, { width, height }) => { if (height) { setDimensions({ src, ratio: width / height }); if (emulation) coreNoteArtRatio(game.id, width / height); } }} />
  </>;
}

/**
 * Portrait key art. Focus visuals (lift, ring, tilt, glare) live in CSS so they cost
 * nothing per frame; positioning is up to the parent.
 */
export const Cover = memo(function Cover({
  game,
  focused,
  shelfFocus,
  running,
  playingDot = false,
  lazy,
  onClick,
  onOptions,
  showName,
  installMark = true,
  storeMark = true,
  gamePassMark = true,
  bottomPassBadge = false,
  storeArtwork = false,
  storeCoverVisible,
  artEdge: edge,
  className = "",
  shape,
  aspect,
  alwaysSquare = false,
  searchResult,
  coreSuspended = false,
}: {
  game: Game;
  focused: boolean;
  shelfFocus?: React.RefCallback<HTMLDivElement>;
  running?: boolean;
  playingDot?: boolean;
  lazy?: boolean;
  /** Keep it stable: covers come by the hundred, and a new function renders each one again. */
  onClick?: (game: Game) => void;
  onOptions?: (game: Game) => void;
  showName?: boolean;
  /** The download mark on games that aren't installed; off where everything is to install. */
  installMark?: boolean;
  /** Which store it's from and whether it's on Game Pass; off where that goes without saying. */
  storeMark?: boolean;
  gamePassMark?: boolean;
  bottomPassBadge?: boolean;
  storeArtwork?: boolean;
  /** A live library grid can resolve store covers for the tiles currently in view. */
  storeCoverVisible?: boolean;
  /** Long edge, in pixels, to ask local art at, where the grid has measured its tiles (the Library). */
  artEdge?: number;
  className?: string;
  /** The emulation library's own choice, in place of the PC games' one: the console's box or a square. */
  shape?: "original" | "square";
  /** Width to height of the original box, for `shape` "original". */
  aspect?: number;
  /** Square whatever the cover shape chosen in Settings, for PC and emulated games alike (Andrea, E55: «Per te»). */
  alwaysSquare?: boolean;
  /** Core 2.2.0: in Quick Resume. 2.3.0: its line under the art in red, as a running game's is green (eternal/theme.css). */
  coreSuspended?: boolean;
  /** Only global search fills the entire square and distinguishes buying from downloading. */
  searchResult?: "buy" | "download" | "ready";
}) {
  const coreCovered = useCovered(game); // Core 3.5.0 (drawing 61): Cover and Hide cover an adult game's picture and name
  const rommInstall = useRommInstall(game.id); // Core: a RomM download shows its bar like any install
  const sourceInstall = useSourceInstall(game.id); // Core 2.0.0: a My sources download on Home's rail (src/eternal/home/rail.ts)
  const install = useStore((s) => s.installs[game.id]) ?? rommInstall ?? sourceInstall;
  const progress = install && installBarPercent(install);
  const pcSquare = useStore((s) => !storeArtwork && isGame(game) && s.settings?.aster?.gameCoverShape === "square");
  const search = searchResult !== undefined;
  const update = useGameUpdate(game.installed && !install ? game.id : undefined);
  const buy = searchResult === "buy";
  const square = search || (shape ? shape === "square" : alwaysSquare || pcSquare);
  const emulation = Boolean(shape || game.emulationPlatform);
  const coverFrame = useRef<HTMLDivElement>(null);
  const gogLookup = !square && (storeCoverVisible ?? focused);
  useGogCover(game, { enabled: gogLookup, edge, tile: coverFrame });
  // Andrea, 14 Dec: a GOG game not installed never shows its horizontal banner while its vertical cover is
  // on the way: the tile waits with the game's name. The banner is left for the games GOG has no cover for.
  const known = square ? false : knownGogPortrait(game);
  const gogPortrait = known || undefined;
  const awaitingPortrait = known === undefined && gogLookup;
  const coreBox = useCoreBoxArt(game, emulation && !square && !search); // Core: its banner over clean art (src/eternal/game/boxArt.tsx)
  const art = coreBox.sources(awaitingPortrait ? [] : emulation ? [...emulationCoverSources(game, square), ...((search || alwaysSquare) && square ? emulationCoverSources(game, false) : [])]
    : pcCoverSources(game, square, gogPortrait));
  const showStore = useStore((s) => storeMark && game.source !== "custom" && s.settings?.aster?.showCoverStore !== false);
  const showFavorite = useStore((s) => game.favorite && s.settings?.aster?.showCoverFavorite !== false);
  // A Game Pass title the player hasn't bought says "Game Pass" in its store badge (part of the store icons:
  // the same setting shows or hides both).
  const onPass = useStore((s) => storeMark && gamePassMark && s.settings?.aster?.showCoverStore !== false && isPassTitle(game));
  // An app being open isn't playing: its tile on the Apps tab shows that quietly.
  const playing = running && isGame(game) && !isTool(game); // Core: tools never show as playing
  const coreMarks = useCoreMarks();
  const coreRunLine = coreMarks && playingDot && playing; // Core: Home draws the running game's line in green, no dot
  const coreSuspendLine = coreMarks && playingDot && coreSuspended && isGame(game) && !isTool(game); // Core 2.3.0: a red line in Quick Resume
  const coreSuspendBadge = !playingDot && coreSuspended && isGame(game) && !isTool(game); // Core 2.5.0: Library and Emulation say Suspended
  // Core 2.0.0 (T15Library): just the download icon on a tile that isn't installed, its size beside it on focus, and
  // a ring with the percent while it downloads; nothing under the tile.
  const coreInstall = coreMarks && !search && !storeArtwork && !game.installed && installMark && !install;
  const coreDownload = coreMarks && !search && !storeArtwork && !!install; // Core 2.0.0: the ring in place of the bar
  const status = game.tags?.includes("leaving") ? "leaving" : game.tags?.includes("new") ? "new" : null;
  const showPass = onPass;
  const leavingWithPass = status === "leaving" && showPass && !bottomPassBadge;
  const passBadge = status && <span className={`cover-badge is-${status}${bottomPassBadge ? " cover-edge-badge" : ""}`}>
    {t(status === "new" ? "New" : "Leaving")}
  </span>;
  return (
    <div className={`cover ${square ? "game-cover-square" : ""} ${isGame(game) ? "game-cover" : ""} ${focused ? "is-focused" : ""} ${game.installed || storeArtwork ? "" : "is-uninstalled"}${coreRunLine ? " core-is-running" : ""}${coreSuspendLine ? " core-is-suspended" : ""}${coreInstall ? " core-install" : ""} ${className}`} onClick={onClick && (() => onClick(game))} data-id={game.id}
      ref={focused ? shelfFocus : undefined}
      role={shelfFocus ? "button" : undefined} tabIndex={shelfFocus && focused ? -1 : undefined}
      aria-label={shelfFocus ? [coreCovered ? coveredTitle() : game.name, t(game.installed ? "Installed" : "Not installed"), ...(update ? [t("Update available")] : [])].join(", ") : undefined}
      data-ui-click={onClick ? "" : undefined} data-ui-context={onOptions ? "" : undefined}
      data-core-family={useCoreFamily(game, storeArtwork, isGame(game))} /* Core: platform focus edge (src/eternal/family) */
      data-core-boxart={coreBox.mode}
      style={!square && aspect ? { "--cover-aspect": aspect, ...coreBox.style } as React.CSSProperties : coreBox.style as React.CSSProperties | undefined}
      onContextMenu={onOptions && ((event) => {
        event.preventDefault();
        event.stopPropagation();
        onOptions(game);
      })}>
      <div className="cover-frame" ref={coverFrame}>
        {/* Point 199: in search too an emulated game's box is fitted, never cut to fill the square. */}
        {coreCovered ? <CoveredArt /> : (emulation || !search) && (square || emulation || isUninstalledGog(game))
          ? <FittedCoverArt key={art.join("|")} game={game} sources={art} lazy={lazy} edge={edge}
              aspect={square ? 1 : aspect ?? 2 / 3} emulation={emulation} />
          : <Img srcs={art} className="cover-img" lazy={lazy} cacheLocalCover tilePreview storePortrait={!square && !emulation && game.source !== "custom"} edge={edge} showLoading
              fallback={<CoverPlaceholder game={game} />} />}
        {coreBox.banner}
        <div className="cover-gloss" />
        <span className="core-family-edge" aria-hidden="true" />{/* Core: Mastery edge (src/eternal/family) */}
        <div className="cover-shine" />
        {install && !coreDownload ? progress !== undefined && (
          <span className="cover-progress">
            <span style={{ width: `${progress}%` }} />
          </span>
        ) : coreSuspendBadge ? <SuspendedBadge /> : playing ? (
          coreRunLine ? null : playingDot ? <span className="cover-playing-dot live-dot" role="img" aria-label={t("Playing")} />
            : <span className="cover-badge">{t("Playing")}</span>
        ) : passBadge ? (bottomPassBadge || leavingWithPass ? null : passBadge) : storeArtwork && game.tags && !game.tags.includes("store") ? (
          <span className="cover-badge">{t("Owned")}</span>
        ) : storeArtwork && comingLabel(game) ? (
          <span className="cover-badge is-new">{comingLabel(game)}</span>
        ) : game.discount ? (
          <span className="cover-badge is-deal">-{game.discount}%</span>
        ) : null}
        {(coreInstall || coreDownload) && <CoreInstallMark game={game} install={install} focused={!!focused} />}{/* Core 2.0.0: icon, size on focus, ring (src/eternal/game/installMark.tsx) */}
        {!coreInstall && !game.installed && installMark && !install && searchResult !== "ready" && (
          <span className="cover-install" aria-label={t(buy ? "Buy" : "Not installed")}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={buy ? 1.9 : 2} strokeLinecap="round" strokeLinejoin="round">{buy ? BAG_ICON : DOWNLOAD}</svg>
          </span>
        )}
        {!install && (showStore || showPass || !!(game.steamFamilyPoolSize || game.steamFamilyCopies)) && (
          <span className="cover-marks">
            {leavingWithPass && !playing && passBadge}
            {!!(game.steamFamilyPoolSize || game.steamFamilyCopies) && <SteamFamily game={game} />}
            {(showStore || showPass) && <span className={`cover-store${showPass ? " is-pass" : ""}`}>{showPass ? <><SourceIcon source="xbox" />Game Pass</> : <SourceIcon source={game.source} />}</span>}
          </span>
        )}
        {update && (coreMarks
          // Core 3.5.0 (drawings 51, 52): a red arrow on the cover that lands once; it leaves when the update is in.
          ? <span className="core-cover-update" role="img" aria-label={t("Update available")}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M6 11l6-6 6 6" /></svg></span>
          : <span className="cover-update" role="img" aria-label={t("Update available")}><AsterIcon name="libraryRefresh" /></span>)}
        {showFavorite && (
          <span className="cover-fav" aria-label={t("Favorited")}>
            <svg viewBox="0 0 24 24"><path d="M12 3.5l2.5 5.4 5.9.6-4.4 4 1.3 5.8L12 16.4l-5.3 2.9L8 13.5l-4.4-4 5.9-.6z" /></svg>
          </span>
        )}
      </div>
      {!coreCovered && game.userTag?.trim() && <CoverTag tag={game.userTag.trim()} focused={focused} frame={coverFrame} />}
      {bottomPassBadge && !install && !playing && passBadge}
      {showName && <div className="cover-name">{coreCovered ? coveredTitle() : game.name}</div>}
    </div>
  );
});
