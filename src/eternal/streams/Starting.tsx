// Core 2.1.0 (board T20Stremio, "Starting"): the calm screen while a stream opens. The title's art over its picture,
// one thin accent line and STARTING; no peers, speed or share downloaded. After 10 seconds the line reads TAKING
// LONGER THAN USUAL and X shows those figures. Drawn by Aster's
// CinemaLoadingScreen in place of its own layout while Core's marks are on (Aster mode keeps Aster's screen).
// Core 3.0.0 (B7, his 2.5.0 tour: "Loading icon is tiny"): the popcorn is about 9rem tall and centred on the screen
// (2.1.0 drew it 4rem tall in the bottom-right corner); the Details hint stays in the corner.
import { useEffect, useState, type CSSProperties } from "react";
import { Glyph } from "../../components/Glyph";
import { locale, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { cinemaText as c } from "../../locales/cinema";
import { CinemaPopcorn } from "../../views/CinemaPopcorn";
import "./starting.css";

type Reading = { speed?: number | null; peers?: { connected?: number } | null; received?: number | null; total?: number | null };

const LATE_MS = 10_000;

export function CoreStarting({ title, image, artReady, logo, logoReady, onLogo, onLogoFailed, reading, leaving, continued }: {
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
}) {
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
    aria-hidden={leaving || undefined} role="status" aria-label={late ? t("Taking longer than usual") : t("Starting")}>
    {image && <div className="cinema-player-art core-starting-art" data-ready={artReady || undefined} aria-hidden="true"
      style={{ "--cinema-player-art": `url("${encodeURI(image).replace(/"/g, "%22")}")` } as CSSProperties} />}
    <div className="core-starting-copy">
      {logo ? <img className="cinema-status-logo core-starting-logo" src={logo} alt={title} data-ready={logoReady || undefined} onLoad={onLogo} onError={onLogoFailed} />
        : <strong className="core-starting-title">{title}</strong>}
      {logo && <div className="core-starting-name">{title}</div>}
      <div className="core-starting-line" aria-hidden="true"><i /></div>
      <div className="core-starting-word">{late ? t("Taking longer than usual") : t("Starting")}</div>
      {late && details && <dl className="core-starting-details">
        <div><dt>{c("Connected peers")}</dt><dd>{integer.format(Math.round(reading?.peers?.connected ?? 0))}</dd></div>
        <div><dt>{c("Download speed")}</dt><dd>{rate.format(Math.max(0, reading?.speed ?? 0) / 1024 ** 2)} MiB/s</dd></div>
        <div><dt>{t("Downloaded")}</dt><dd>{percent.format(share)}</dd></div>
      </dl>}
    </div>
    <span className="core-starting-popcorn" aria-hidden="true"><CinemaPopcorn appear={false} /></span>
    <div className="core-starting-corner" aria-hidden="true">
      {late && <span className="core-starting-hint"><Glyph b="x" size={0.8} />{details ? t("Hide details") : t("Details")}</span>}
    </div>
  </div>;
}
