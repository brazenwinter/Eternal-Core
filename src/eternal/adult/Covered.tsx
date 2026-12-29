// Core 3.5.0 (drawing 61 T34Adult, "What you'll see"): a covered adult game keeps its place without its picture or name.
// The tile is gunmetal black with a thin outline, a crossed-out eye and "Covered"; its page asks once before it shows them.
import { t } from "../../i18n";
import { useAdultPage } from "./adult";
import "./adult.css";

export const EYE_OFF = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z" /><path d="M4 4l16 16" />
</svg>;

/** The covered picture, in place of a cover's art (src/components/Cover.tsx hook). */
export function CoveredArt({ small = false }: { small?: boolean }) {
  return <div className={`core-covered${small ? " is-small" : ""}`} role="img" aria-label={t("Covered")}>
    <span className="core-covered-eye">{EYE_OFF}</span>
    <span className="core-covered-word">{t("Covered")}</span>
  </div>;
}

/** Cover and Hide: a covered game's page stays veiled until he says to show it (once per visit to it, his page asks). */
export function AdultVeil() {
  const asking = useAdultPage((state) => state.asking);
  if (!asking) return null;
  return <div className="core-adult-veil" aria-hidden="true"><CoveredArt /></div>;
}
