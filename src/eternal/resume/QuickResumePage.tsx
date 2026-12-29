// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Quick Resume): every suspended game on one page, as Xbox lays it out:
// a grid of the games (his last screenshot of each, else its art), how long ago each was left and what it holds, newest
// first, with Close all as the last place. A resumes, X is the game's Options (Resume, its page, close fully with a held
// A), B goes back. Close all asks once, then closes each game for good through the same close as every Close button
// (closeFully.tsx), one after the other. Opened from a suspended game's Options (game/options.tsx) or `openQuickResumePage`.
import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { ActionConfirmation } from "../../components/ActionConfirmation";
import { GameName } from "../../components/GameName";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { useScrollFocus } from "../../hooks";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { gameById, openGameDetails } from "../../store";
import { api } from "../../api";
import { CoreStarfield } from "../Starfield";
import { useMeanings } from "../controls/useMeanings";
import { OptionsSheet, SHEET_ICONS } from "../ui/OptionsSheet";
import { agoText, isSuspended, resumeGame, useSuspendedGames, type SuspendedGame } from "./api";
import { closeGameFully } from "./closeFully";
import { useIsLeaving } from "./quietClose";
import "./leaving.css";
import { useLeftOffPicture } from "./lastShot";
import { closeQuickResumePage } from "./open";
import { gridStep, heldText, newestFirst } from "./quickResumeRules";
import "./quick-resume-page.css";

const PRIORITY = Layer.page + 2;

const MOON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d="M17 3.5A8.5 8.5 0 1 0 20.5 15 7 7 0 0 1 17 3.5z" /></svg>;

function Tile({ entry, focused, onPress }: { entry: SuspendedGame; focused: boolean; onPress: () => void }) {
  const game = gameById(entry.id);
  const shot = useLeftOffPicture(entry.id, 720); // 2.5.0: the picture Quick Resume took as it suspended, else his last screenshot
  const name = game?.name ?? entry.title;
  const art = shot ? [shot.src] : game?.art.hero ?? [];
  const [, tick] = useState(0);
  const leaving = useIsLeaving(entry.id); // 2.5.0: closing fully, it dims and slides out
  useEffect(() => { const timer = window.setInterval(() => tick((n) => n + 1), 60_000); return () => window.clearInterval(timer); }, []);
  return <button type="button" className={`core-qr-tile${focused ? " is-focused" : ""}${leaving ? " core-is-leaving" : ""}`} onClick={onPress} aria-label={name}>
    <span className="core-qr-art">
      {art.length > 0 && <Img srcs={art} hero />}
      <span className="core-qr-shade" aria-hidden="true" />
      <span className="core-qr-logo">{game?.art.logo?.length ? <Img srcs={game.art.logo} trim fallback={<GameName name={name} />} /> : <GameName name={name} />}</span>
      {shot?.kind === "screenshot" && <span className="core-qr-chip">{t("Your last screenshot")}</span>}
    </span>
    <span className="core-qr-when"><span className="core-qr-moon">{MOON}</span>{t("Suspended · {when}", { when: agoText(entry.suspendedAt) })}</span>
    {entry.memoryBytes > 0 && <span className="core-qr-held">{t("Holds {size}", { size: heldText(entry.memoryBytes) })}</span>}
  </button>;
}

export function QuickResumePage({ active }: { active: boolean }) {
  const games = newestFirst(useSuspendedGames());
  const [at, setAt] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [asking, setAsking] = useState(false);
  const [closing, setClosing] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const count = games.length;
  const focus = Math.min(at, count);
  const current = focus < count ? games[focus] : null;
  const onCloseAll = count > 0 && focus === count;

  const resume = (entry: SuspendedGame) => { closeQuickResumePage(); void resumeGame(entry.id); };
  const closeAll = async () => {
    setAsking(false);
    setClosing(true);
    const list = [...games];
    api.log("info", `[core:resume] Close all from the Quick Resume page: ${list.length} game(s)`);
    // Core 3.4.0 (code check N1417): a game resumed while Close all works is no longer suspended and is left alone.
    for (const entry of list) {
      if (!isSuspended(entry.id)) { api.log("info", `[core:resume] Close all: ${entry.id} was resumed meanwhile; left running`); continue; }
      await closeGameFully(gameById(entry.id) ?? entry.id, "Quick Resume › Close all");
    }
    setClosing(false);
  };
  const press = () => {
    if (closing) return;
    if (onCloseAll) return setAsking(true);
    if (current) resume(current);
  };

  const live = active && !sheet && !asking;
  useMeanings("screen", {
    select: press,
    back: () => closeQuickResumePage(),
    options: () => { if (current && !closing) setSheet(true); },
  }, PRIORITY, live);
  useInput((action) => {
    switch (action) {
      case "up": case "down": case "left": case "right": {
        const next = gridStep(focus, count, action);
        return next === focus ? "edge" : setAt(next);
      }
      default: return false;
    }
  }, PRIORITY, live);
  const hints: Hint[] = !count ? [["b", "Back"]] : onCloseAll ? [["a", "Close all"], ["b", "Back"]] : [["a", "Resume"], ["x", "Options"], ["b", "Back"]];
  useHints(hints, PRIORITY, live);
  useScrollFocus(grid, focus, { enabled: live });
  const held = games.reduce((sum, entry) => sum + (entry.memoryBytes || 0), 0);
  const currentGame = current ? gameById(current.id) : undefined;

  return <motion.section className="core-qr-page" aria-label={t("Quick Resume")} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
    <CoreStarfield />
    <div className="core-qr-main">
      <h1 className="core-qr-h1">{t("Quick Resume")}</h1>
      <p className="core-qr-sub">{!count ? t("Nothing is suspended right now.")
        : [count === 1 ? t("1 game waiting where you left it") : t("{n} games waiting where you left them", { n: count }), held ? t("{size} held", { size: heldText(held) }) : ""].filter(Boolean).join(" · ")}</p>
      {count > 0 && <div ref={grid} className="core-qr-grid">
        {games.map((entry, index) => <Tile key={entry.id} entry={entry} focused={index === focus} onPress={() => { if (closing) return; setAt(index); resume(entry); }} />)}
        <button type="button" className={`core-qr-tile core-qr-closeall${onCloseAll ? " is-focused" : ""}${closing ? " is-busy" : ""}`}
          onClick={() => { setAt(count); setAsking(true); }}>
          <span className="core-qr-art core-qr-closeall-art">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            <b>{closing ? t("Closing…") : t("Close all")}</b>
          </span>
          <span className="core-qr-when">{t("Closes every suspended game for good")}</span>
        </button>
      </div>}
    </div>
    <OptionsSheet open={active && sheet && !!current} context={currentGame?.name ?? current?.title ?? ""} onClose={() => setSheet(false)} sections={[{ rows: current ? [
      { id: "resume", label: t("Resume"), icon: SHEET_ICONS.play, run: () => resume(current) },
      ...(currentGame ? [{ id: "page", label: t("Go to the game's page"), icon: SHEET_ICONS.library, chevron: true,
        run: () => { closeQuickResumePage(); openGameDetails(currentGame); } }] : []),
      { id: "close", label: t("Close fully"), sub: t("Hold A. Whatever wasn't saved is lost"), icon: SHEET_ICONS.close, danger: true,
        run: () => "stay" as const, forGood: () => { void closeGameFully(currentGame ?? current.id, "Quick Resume page"); }, forGoodLabel: "close fully" },
    ] : [] }]} />
    {asking && <ActionConfirmation danger icon="trash" showCancel cancelLabel={t("Keep them")} priority={Layer.modal + 4}
      title={count === 1 ? t("Close the suspended game?") : t("Close all {n} suspended games?", { n: count })}
      description={t("Each one closes for good. Whatever wasn't saved in them is lost.")} confirmLabel={t("Close all")}
      close={() => setAsking(false)} confirm={() => void closeAll()} />}
  </motion.section>;
}
