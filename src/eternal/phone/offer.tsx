// Core 3.2.0 (board M32Phone, "Right after a capture"): the capture notice offers "Home, then X to your phone". Home first, so
// the game never gets the press. Drawn in the main window and in the overlay window above a game (media/CaptureToast.tsx).
import { Glyph } from "../../components/Glyph";
import { t } from "../../i18n";
import { shortcutTable } from "../controls/shortcuts";
import "./phone.css";

/** Home + X reaches Core only when his table runs something on it (Rust reads table rows only). */
export function phoneOffered(): boolean {
  try { return !!shortcutTable()["home+x"]; } catch { return false; }
}

export function PhoneOffer() {
  return <span className="core-phone-offer"><span>{t("Home, then")}</span><Glyph b="x" />{t("to your phone")}</span>;
}
