// Core 3.1.0 (board M31Pair, "Connect to RomM with a code"): scan, approve on your phone, done. Core asks RomM for a pairing
// and shows its short code and a QR code of RomM's own approval page (romm_pair.rs, `romm_pair_start`); he approves on his
// phone, where RomM says what Core asks for; this screen moves on by itself (`romm_pair_poll`). The code lasts ten minutes
// and works once. Core never asks for permission to delete games. Once pairing works the RomM password Core kept goes
// (only after the token is checked, romm_pair.rs `forget_password`). A RomM without this keeps the 8-digit code from its page.
import qrcode from "qrcode-generator";
import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { useHints } from "../../components/Hints";
import { errorText, t } from "../../i18n";
import { Layer, useInput, type Action } from "../../input";
import { toast } from "../../store";
import { refreshCoreSecrets } from "../coreApi";
import { useMeanings } from "../controls/useMeanings";
import { SEC, CURVE } from "../look/motion";
import { refreshRommPlatforms, useRomm } from "../romm";
import { eternalSettings } from "../settings";
import { OptionsSheet, SHEET_ICONS } from "../ui/OptionsSheet";
import { forgetPassword, refreshSaves, useSaves } from "./api";
import { PairFlow } from "./rows";
import { countdown } from "./savesModel";
import { PAGE_PRIORITY, SavePage } from "./SavesPage";
import { closeSavePage, nowSeconds, pairCancel, pairPoll, pairStart, type Started } from "./screens";

type Phase = "starting" | "showing" | "done" | "denied" | "expired" | "failed" | "unsupported" | "no-address";

function host(address: string): string {
  try { return new URL(address).hostname || address; } catch { return address; }
}

export function PairPage() {
  const address = eternalSettings().rommUrl;
  const [phase, setPhase] = useState<Phase>(address ? "starting" : "no-address");
  const [started, setStarted] = useState<Started | null>(null);
  const [line, setLine] = useState<string | null>(null);
  const [now, setNow] = useState(nowSeconds());
  const [options, setOptions] = useState(false);
  const [typing, setTyping] = useState(false);
  const pair = useSaves((state) => state.pair);
  const games = useRomm((state) => state.platforms.reduce((sum, platform) => sum + (platform.romCount || 0), 0));
  const live = useRef(true);

  const begin = () => {
    if (!address) return;
    setPhase("starting");
    setLine(null);
    void pairStart(address).then((answer) => {
      if (!live.current) return;
      setStarted(answer);
      setPhase(answer.supported ? "showing" : "unsupported");
    }, (error) => { if (live.current) { setLine(errorText(error)); setPhase("failed"); } });
  };
  useEffect(() => { live.current = true; begin(); return () => { live.current = false; pairCancel(); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (phase !== "showing") return;
    const timer = window.setInterval(() => {
      setNow(nowSeconds());
      void pairPoll(address).then((polled) => {
        if (!live.current) return;
        if (polled.line) setLine(polled.line);
        if (polled.state === "done") {
          setPhase("done");
          void refreshCoreSecrets().then(refreshRommPlatforms);
          void refreshSaves();
        } else if (polled.state === "denied" || polled.state === "expired" || polled.state === "failed") setPhase(polled.state);
      }).catch(() => {});
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase, address]);

  const qr = useMemo(() => {
    if (!started?.url) return null;
    const code = qrcode(0, "M");
    code.addData(started.url);
    code.make();
    return code.createDataURL(8, 0);
  }, [started?.url]);

  const finish = () => {
    if (pair?.passwordStored) void forgetPassword();
    closeSavePage();
  };
  const active = !options && !typing;
  useInput((action: Action, _repeat, phase_) => {
    if (phase_ === "release") return false;
    if (action !== "a") return false;
    if (phase === "done") { finish(); return; }
    if (phase === "denied" || phase === "expired" || phase === "failed") { begin(); return; }
    if (phase === "unsupported") { setTyping(true); return; }
    return "silent";
  }, PAGE_PRIORITY, active);
  useMeanings("screen", { back: () => { pairCancel(); closeSavePage(); }, options: () => setOptions(true) }, PAGE_PRIORITY, active);
  const aLabel = phase === "done" ? "Done" : phase === "unsupported" ? "Type the code" : phase === "denied" || phase === "expired" || phase === "failed" ? "New code" : null;
  useHints([...(aLabel ? [["a", aLabel] as ["a", string]] : []), ["x", "Options"], ["b", "Back"]], PAGE_PRIORITY, active);

  return <SavePage label={t("Connect to RomM")}>
    <div className="core-sv-crumb">{t("Settings  ›  Emulation")}</div>
    <h1 className="core-sv-title" style={{ fontSize: "3rem" }}>{t("Connect to RomM")}</h1>
    {phase === "done" ? <motion.div className="core-sv-connected" initial={{ opacity: 0, scale: .96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: SEC.move, ease: CURVE.pop }}>
      <b>{t("Connected to {server}", { server: host(address) })}</b>
      <small>{games ? t("{n} games · saves can travel", { n: games.toLocaleString() }) : t("Saves can travel")}</small>
      {pair?.passwordStored && <small>{t("Core forgets the RomM password it kept, now that pairing works.")}</small>}
      <span className="core-sv-button is-primary" role="button" data-ui-click="" onClick={finish}>{t("Done")}</span>
    </motion.div>
    : phase === "no-address" ? <div className="core-sv-empty"><h2>{t("Add your RomM's address first")}</h2>
      <p className="core-sv-quiet">{t("In Settings › Emulation › RomM, Server address. Then come back here.")}</p></div>
    : phase === "unsupported" ? <div className="core-sv-empty"><h2>{t("Your RomM pairs with a code from its own page")}</h2>
      <p className="core-sv-quiet">{t("In RomM, open your profile, make a client token for Core and press Pair. A types the 8 digits it shows. No password kept.")}</p></div>
    : <div className="core-sv-pair">
      <div className={`core-sv-qr${qr ? "" : " is-none"}`}>{qr ? <img src={qr} alt={t("A code your phone can scan")} /> : phase === "starting" ? t("Asking RomM for a code…") : t("Enter the code on any screen with RomM open")}</div>
      <div>
        <h2>{phase === "denied" ? t("RomM said no") : phase === "expired" ? t("The code ran out") : phase === "failed" ? t("That didn't work") : t("Approve it on your phone")}</h2>
        {phase === "showing" || phase === "starting" ? <ol className="core-sv-steps">
          <li><i>1</i><div><b>{t("Scan the code")}</b><small>{t("It opens your own RomM")}</small></div></li>
          <li><i>2</i><div><b>{t("Check the name and tap Approve")}</b><small>{t("It says what Core is asking for")}</small></div></li>
          <li><i>3</i><div><b>{t("That's it")}</b><small>{t("This screen moves on by itself")}</small></div></li>
        </ol> : <p className="core-sv-quiet">{phase === "denied" ? t("Nothing changed. A asks RomM for a new code.")
          : phase === "expired" ? t("Codes last ten minutes and work once. A asks for a new one.") : line ?? t("A tries again.")}</p>}
        {started?.userCode && phase === "showing" && <>
          <div className="core-sv-code-hint">{t("No camera? Open RomM on any screen and enter")}</div>
          <div className="core-sv-code">{started.userCode}</div>
        </>}
        {line && phase === "showing" && <p className="core-sv-quiet core-sv-dim">{line}</p>}
      </div>
      {started && phase === "showing" && <div className="core-sv-timer"><small>{t("Good for")}</small><b>{countdown(started.expiresAt, now)}</b></div>}
    </div>}
    <OptionsSheet open={options} title={t("Connect to RomM")} onClose={() => setOptions(false)} priority={Layer.modal}
      note={t("Core never asks RomM for permission to delete games.")}
      sections={[{ rows: [
        { id: "new", label: t("New code"), sub: t("Starts again with a fresh code"), icon: SHEET_ICONS.refresh, run: () => begin() },
        { id: "typed", label: t("Type the code from RomM's page"), sub: t("For a RomM that pairs from its own profile page"), icon: SHEET_ICONS.key, run: () => setTyping(true) },
        { id: "password", label: t("Use a password instead"), sub: t("Username and Password in Settings › Emulation › RomM"), icon: SHEET_ICONS.sliders,
          run: () => { pairCancel(); closeSavePage(); toast(t("Username and Password are just above Connect to RomM."), "info"); } },
      ] }]} />
    {typing && <PairFlow onClose={() => { setTyping(false); void refreshSaves(); }} />}
  </SavePage>;
}
