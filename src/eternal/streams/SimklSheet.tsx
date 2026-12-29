// Core 3.4.0 (Simkl): Settings › Stremio › Simkl. The sign-in sheet in Core's own sheet style (the one the Trakt sheet had):
// a code and a QR code that opens Simkl's PIN page with the code filled in, approved on his phone; the sheet moves on by
// itself. Simkl's device sign-in needs no secret, so there is nothing to type here. Connected, it offers Disconnect.
import qrcode from "qrcode-generator";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { errorText, t } from "../../i18n";
import { toast } from "../../store";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { readSimklPlaces, refreshSimkl, simklDisconnect, simklPoll, simklStart, useSimkl, type SimklCode } from "./simkl";
import "./simkl.css";

export { SIMKL_FLOW } from "./simkl";

type Phase = "starting" | "showing" | "done" | "denied" | "expired" | "failed";

/** The page his phone opens (Simkl's own address, shown without "https://"). */
const shortUrl = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

export function SimklFlow({ onClose }: { onClose: () => void }) {
  const { configured, connected, can_write } = useSimkl();
  const [phase, setPhase] = useState<Phase>("starting");
  const [code, setCode] = useState<SimklCode | null>(null);
  const [line, setLine] = useState<string | null>(null);
  const [open, setOpen] = useState(true);
  const live = useRef(true);
  const asking = configured && !connected && phase !== "done";

  const begin = () => {
    setPhase("starting"); setLine(null); setCode(null);
    void simklStart().then((answer) => { if (live.current) { setCode(answer); setPhase("showing"); } },
      (error) => { if (live.current) { setLine(errorText(error)); setPhase("failed"); } });
  };
  useEffect(() => { live.current = true; void refreshSimkl(); return () => { live.current = false; }; }, []);
  useEffect(() => { if (asking && phase === "starting" && !code && !line) begin(); }, [asking]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (phase !== "showing" || !code) return;
    let wait = code.interval * 1000;
    let timer = 0;
    const tick = () => {
      void simklPoll().then((word) => {
        if (!live.current) return;
        if (word === "connected") { setPhase("done"); void refreshSimkl().then(() => readSimklPlaces(true)); return; }
        if (word === "expired" || word === "denied") { setPhase(word); return; }
        if (word === "badapp") { setLine(t("Simkl doesn't recognise Core's app. It needs to be a TV and devices app.")); setPhase("failed"); return; }
        if (word === "slow") wait += 5000; // Simkl: add five seconds and carry on
        timer = window.setTimeout(tick, wait);
      }, (error) => { if (live.current) { setLine(errorText(error)); setPhase("failed"); } });
    };
    timer = window.setTimeout(tick, wait);
    return () => window.clearTimeout(timer);
  }, [phase, code]);

  const qr = useMemo(() => {
    const target = code?.verification_url_complete || code?.verification_url;
    if (!target) return null;
    const image = qrcode(0, "M");
    image.addData(target);
    image.make();
    return image.createDataURL(6, 0);
  }, [code?.verification_url_complete, code?.verification_url]);

  const close = () => setOpen(false);
  let rows: SheetRow[];
  let lead: ReactNode;
  if (!configured) {
    lead = <div className="core-simkl-lead"><b>{t("Simkl isn't set up in this copy of Core")}</b>
      <small>{t("Core needs its own Simkl app first. Nothing is sent.")}</small></div>;
    rows = [{ id: "done", label: t("Done"), icon: SHEET_ICONS.check, run: close }];
  } else if (connected && phase !== "showing") {
    lead = <div className="core-simkl-lead"><b>{phase === "done" ? t("Simkl is connected") : t("Connected to Simkl")}</b>
      <small>{can_write ? t("What you watch here shows in Nuvio, and Nuvio's saved places show in Continue watching. The newer one wins.")
        : t("Simkl let Core read your places but not send what you watch. Connect again to allow both.")}</small></div>;
    rows = [
      { id: "done", label: t("Done"), icon: SHEET_ICONS.check, run: close },
      ...(can_write ? [] : [{ id: "again", label: t("Connect again"), icon: SHEET_ICONS.refresh, run: () => { void simklDisconnect().then(begin); return "stay" as const; } }]),
      { id: "disconnect", label: t("Disconnect Simkl"), sub: t("Core stops telling Simkl what you watch. Your Simkl history stays."), icon: SHEET_ICONS.power,
        run: () => void simklDisconnect().then(() => toast(t("Simkl disconnected"), "info")).catch((error) => toast(errorText(error), "warn")) },
    ];
  } else {
    const title = phase === "denied" ? t("Simkl said no") : phase === "expired" ? t("The code ran out") : phase === "failed" ? t("That didn't work")
      : t("Approve it on your phone");
    lead = <div className="core-simkl-lead is-code">
      <div className={`core-simkl-qr${qr ? "" : " is-none"}`}>{qr ? <img src={qr} alt={t("A code your phone can scan")} /> : null}</div>
      <div>
        <b>{title}</b>
        {phase === "showing" && code ? <>
          <small>{t("Scan it, or open {page} on your phone, and enter", { page: shortUrl(code.verification_url) })}</small>
          <div className="core-simkl-code">{code.user_code}</div>
          <small className="core-simkl-dim">{t("This sheet moves on by itself.")}</small>
        </> : <small>{phase === "starting" ? t("Asking Simkl for a code…") : phase === "denied" ? t("Nothing changed. New code asks again.")
          : phase === "expired" ? t("Codes last fifteen minutes. New code asks for another.") : line ?? t("New code tries again.")}</small>}
      </div>
    </div>;
    rows = [{ id: "new", label: t("New code"), icon: SHEET_ICONS.refresh, run: () => { begin(); return "stay"; } }];
  }
  return <OptionsSheet open={open} title={t("Simkl")} lead={lead} onClose={close} onClosed={onClose}
    note={t("Only what you play in Core is sent. The sign-in is kept in Windows' Credential Manager.")} sections={[{ rows }]} />;
}
