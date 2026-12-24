// Core 2.1.0 (board T20Stremio, "Starting"): the calm screen while a stream opens. The title's art over its picture,
// one thin accent line and STARTING; no peers, speed or share downloaded. After 10 seconds the line reads TAKING
// LONGER THAN USUAL and X shows those figures. Drawn by Aster's
// CinemaLoadingScreen in place of its own layout while Core's marks are on (Aster mode keeps Aster's screen).
// Core 3.1.0 (3.0.0 tour V1: "the popcorn icon should be reverted to its previous size and place"): back to 2.5.0's, 4rem
// tall in the bottom-right corner beside the Details hint. 3.0.0's centred 9rem popcorn came from a misread of his 2.5.0
// note: the "tiny loading icon" was Ways to watch's searching orb (StreamingTab.tsx, now about 8rem).
// Core 3.2.0 (3.1.0 tour V3, board Tour31Ways, redrawn and waiting for his OK): the screen names the step it waits on: the
// add-ons (done by now), then the debrid service ("Real-Debrid is getting it ready"), the people sharing it or the link,
// then "Buffering a few seconds", from the way being opened (startingWay.ts) and the player's own phase. Three step marks
// under it (a tick, a crimson dot breathing on the one it waits on, a ring for the next), a line that fills a step at a
// time in place of the old sweep, and the add-on's name by the popcorn. A way picked by hand says the next way starts at
// 20 s.
import { useEffect, useState, type CSSProperties } from "react";
import { Glyph } from "../../components/Glyph";
import { locale, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { cinemaText as c } from "../../locales/cinema";
import { CinemaPopcorn } from "../../views/CinemaPopcorn";
import { useStartingWay } from "./startingWay";
import { startingFill, startingSteps } from "./wayRules";
import "./starting.css";

type Reading = { speed?: number | null; peers?: { connected?: number } | null; received?: number | null; total?: number | null };

const LATE_MS = 10_000;

export function CoreStarting({ title, image, artReady, logo, logoReady, onLogo, onLogoFailed, reading, leaving, continued, phase }: {
  title: string;
  image: string | null | undefined;
  artReady: boolean;
  logo: string | null;
  logoReady: boolean;
  onLogo: () => void;
  onLogoFailed: () => void;
  reading: Reading | undefined;
  leaving: boolean;
  continued: boolean;
  /** 3.2.0 (V3): the player's own phase words ("Opening stream" until the file is open, then buffering). */
  phase?: string;
}) {
  const way = useStartingWay((state) => state.way);
  const steps = startingSteps(way, !phase || phase === c("Opening stream") ? "opening" : "buffering");
  const [late, setLate] = useState(false);
  const [details, setDetails] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setLate(true), LATE_MS);
    return () => window.clearTimeout(timer);
  }, []);
  // X, only once it's taking longer than usual: the figures, then X again hides them. Everything else goes on to the player.
  useInput((action) => action === "x" ? setDetails((shown) => !shown) : false, Layer.modal, late && !leaving);

  const integer = new Intl.NumberFormat(locale());
  const rate = new Intl.NumberFormat(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const percent = new Intl.NumberFormat(locale(), { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const share = reading?.total && reading.total > 0 && Number.isFinite(reading.received) ? Math.min(1, Math.max(0, (reading.received ?? 0) / reading.total)) : 0;

  return <div className={`cinema-player-status is-opening is-stream core-starting${continued ? " is-continued" : ""}${leaving ? " is-leaving" : ""}`}
    aria-hidden={leaving || undefined} role="status" aria-label={t(steps.message, steps.values)}>
    {image && <div className="cinema-player-art core-starting-art" data-ready={artReady || undefined} aria-hidden="true"
      style={{ "--cinema-player-art": `url("${encodeURI(image).replace(/"/g, "%22")}")` } as CSSProperties} />}
    <div className="core-starting-copy">
      {logo ? <img className="cinema-status-logo core-starting-logo" src={logo} alt={title} data-ready={logoReady || undefined} onLoad={onLogo} onError={onLogoFailed} />
        : <strong className="core-starting-title">{title}</strong>}
      {logo && <div className="core-starting-name">{title}</div>}
      <div className="core-starting-line" aria-hidden="true"><i style={{ transform: `scaleX(${startingFill(steps.at)})` }} /></div>
      <div className="core-starting-step" key={steps.message}>{t(steps.message, steps.values)}</div>
      <ol className="core-starting-steps" aria-hidden="true">
        {steps.labels.map((label, index) => <li key={index} data-state={index < steps.at ? "done" : index === steps.at ? "now" : "next"}>
          <span className="core-starting-mark" />{t(label)}
        </li>)}
      </ol>
      {late && <div className="core-starting-word">{t("Taking longer than usual")}{way?.nextAfter ? ` · ${t("the next way starts at 20 s")}` : ""}</div>}
      {late && details && <dl className="core-starting-details">
        <div><dt>{c("Connected peers")}</dt><dd>{integer.format(Math.round(reading?.peers?.connected ?? 0))}</dd></div>
        <div><dt>{c("Download speed")}</dt><dd>{rate.format(Math.max(0, reading?.speed ?? 0) / 1024 ** 2)} MiB/s</dd></div>
        <div><dt>{t("Downloaded")}</dt><dd>{percent.format(share)}</dd></div>
      </dl>}
    </div>
    <div className="core-starting-corner" aria-hidden="true">
      {way?.provider && <span className="core-starting-from">{way.provider}</span>}
      <span className="core-starting-popcorn"><CinemaPopcorn appear={false} /></span>
      {late && <span className="core-starting-hint"><Glyph b="x" size={0.8} />{details ? t("Hide details") : t("Details")}</span>}
    </div>
  </div>;
}
