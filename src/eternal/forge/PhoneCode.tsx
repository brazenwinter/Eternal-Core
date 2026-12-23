// Your phone as Forge's keyboard and file drop (spec: mods from anywhere else, and the Nexus key with no typing on
// the TV): a QR code for the small page Core serves on the home network. The page answers only the home network,
// needs the one-time code in the QR and closes after one use or ten minutes. B closes it now.
import { motion } from "motion/react";
import qrcode from "qrcode-generator";
import { useEffect, useMemo, useState } from "react";
import { useHints } from "../../components/Hints";
import { errorText, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { forge, sizeText, type GameRef, type Phone } from "./api";
import { SEC } from "../look/motion";

const PRIORITY = Layer.modal + 3;

export function PhoneCode({ kind, game, onClose }: { kind: "mod" | "key"; game?: GameRef; onClose: (done: boolean) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState<Phone | null>(null);
  useEffect(() => {
    let live = true;
    void forge.phoneStart(kind, game).then((address) => { if (live) setUrl(address); }, (reason) => { if (live) setError(errorText(reason)); });
    return () => { live = false; void forge.phoneStop().catch(() => {}); };
  }, [kind]);
  useEffect(() => {
    if (!url) return;
    const timer = window.setInterval(() => void forge.phoneStatus().then((next) => {
      setStatus(next);
      if (next.state === "done") { window.clearInterval(timer); window.setTimeout(() => onClose(true), 1400); }
      if (next.state === "closed") { window.clearInterval(timer); }
    }).catch(() => {}), 1000);
    return () => window.clearInterval(timer);
  }, [url]);
  const image = useMemo(() => {
    if (!url) return null;
    const code = qrcode(0, "M");
    code.addData(url);
    code.make();
    return code.createDataURL(6, 12);
  }, [url]);
  useInput((action) => { if (action === "b") { onClose(false); return; } return "silent"; }, PRIORITY);
  useHints([["b", "Close"]], PRIORITY);
  const line = error ? error
    : status?.state === "done" ? (kind === "key" ? t("Got your key. It's in Windows' Credential Manager now.") : t("Got it. Forge is on it."))
    : status?.state === "receiving" ? t("Receiving {file} · {size}", { file: status.file ?? "", size: sizeText(status.received) })
    : status?.state === "closed" ? t("The page has closed. Open this again for a new code.")
    : status?.state === "error" ? (status.error ?? t("That didn't work."))
    : kind === "key" ? t("Scan with your phone, then paste your Nexus Mods API key there. Nothing to type on the TV.")
    : t("Scan with your phone, then pick the mod's file (zip, 7z or a ROM patch). Patreon, Discord, anywhere.");
  return <motion.div className="core-forge-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base }}>
    <section className="core-forge-dialog core-forge-phone" aria-label={kind === "key" ? t("Your Nexus Mods key") : t("A mod from your phone")}>
      <h2>{kind === "key" ? t("Your Nexus Mods key") : t("A mod from your phone")}</h2>
      <div className="core-forge-qr">{image ? <img src={image} alt="" /> : <span>{error ? "" : t("Opening…")}</span>}</div>
      <p className="core-forge-phone-line">{line}</p>
      <p className="core-forge-phone-small">{t("Your phone needs to be on the same Wi-Fi. The first time, Windows may ask to let Core through on private networks.")}</p>
    </section>
  </motion.div>;
}
