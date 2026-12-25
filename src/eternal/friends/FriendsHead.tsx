// Core 3.3.0 (board T25Friends, "Only this row changes"): the Friends page's header. L2, the service's mark, R2, its name and
// a dot for each service, then that service's own tabs with L1 and R1. Turning crossfades only the mark and the name
// (200 ms, at once with Reduce Motion), as the Store's header does. The tabs are Aster's section ribbon: Discord's page and
// Core's two draw theirs into the outlet here instead of the top bar.
import { useLayoutEffect, useState } from "react";
import { useReducedMotion } from "motion/react";
import { Glyph } from "../../components/Glyph";
import { SectionRibbonOutlet } from "../../components/SectionRibbon";
import { t } from "../../i18n";
import { FRIEND_SERVICE_NAMES, type FriendsService } from "./friendsRules";
import { ServiceMark } from "./icon";
import { useSteamCallNow } from "./parts";

export function FriendsHead({ service, services, active, fade, onTurn }: {
  service: FriendsService; services: readonly FriendsService[]; active: boolean; fade: boolean; onTurn: (side: -1 | 1) => void;
}) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(service);
  const [leaving, setLeaving] = useState<FriendsService | null>(null);
  useLayoutEffect(() => {
    if (service === shown) return;
    if (reduced || !fade) { setShown(service); return; }
    setLeaving(shown);
    setShown(service);
    const timer = window.setTimeout(() => setLeaving(null), 200);
    return () => window.clearTimeout(timer);
  }, [service]); // eslint-disable-line react-hooks/exhaustive-deps
  const call = useSteamCallNow();
  const turns = services.length > 1;
  const face = (which: FriendsService) => <><ServiceMark service={which} /><span>{FRIEND_SERVICE_NAMES[which]}</span></>;
  return <header className="core-friends-head">
    <div className="core-friends-turn" aria-label={FRIEND_SERVICE_NAMES[service]}>
      {turns && <button type="button" tabIndex={-1} className="core-friends-trigger" aria-label={t("Previous")} onClick={() => onTurn(-1)}><Glyph b="lt" size={0.9} /></button>}
      <span className="core-friends-mark">
        {leaving && <span key={`out-${leaving}`} className="core-friends-face is-leaving" aria-hidden="true">{face(leaving)}</span>}
        <span key={`in-${shown}`} className={"core-friends-face" + (leaving ? " is-arriving" : "")}>{face(shown)}</span>
        {turns && <span className="core-friends-dots" aria-hidden="true">{services.map((entry) => <i key={entry} className={entry === service ? "is-on" : undefined} />)}</span>}
      </span>
      {turns && <button type="button" tabIndex={-1} className="core-friends-trigger" aria-label={t("Next")} onClick={() => onTurn(1)}><Glyph b="rt" size={0.9} /></button>}
    </div>
    <SectionRibbonOutlet active={active} />
    {/* Discord's page keeps its own call bar; a Steam call that is on shows here meanwhile. */}
    {service === "discord" && call && <span className="core-friends-call"><ServiceMark service="steam" />
      <span dir="auto">{call.name ? t("In a call with {name}", { name: call.name }) : t("In a call on Steam")}</span></span>}
  </header>;
}
