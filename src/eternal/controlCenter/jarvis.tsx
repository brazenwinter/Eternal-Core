// Core's Jarvis widget (approved 19 Dec, Page2.dc.html): Jarvis's current line and three ways to ask him
// for a game. The line and the picks come from the Jarvis tab's code (src/eternal/jarvis/api.ts, the home
// build's); this card only shows them. Jarvis's colour is cyan; the rest of Core stays crimson.
import { t } from "../../i18n";
import { jarvisPick, useJarvisLine } from "../jarvis/api";
import { CorePanel } from "./panel";

type Leave = (action: () => void, restore?: boolean, showMain?: boolean) => void;
type Pick = "surprise" | "short" | "finish";
const PICKS: { id: Pick; label: string }[] = [
  { id: "surprise", label: "Surprise me" }, { id: "short", label: "Something short" }, { id: "finish", label: "Finish one" },
];

function JarvisMark() {
  return <svg className="core-ccj-mark" viewBox="0 0 24 24" role="img" aria-label="Jarvis">
    <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.6" />
    <circle cx="12" cy="12" r="6.3" fill="none" stroke="currentColor" strokeOpacity=".35" strokeWidth="1" />
    <circle cx="12" cy="12" r="4" fill="currentColor" />
  </svg>;
}

// Picking leaves Core's panel for the main window, where the Jarvis tab shows the game.
const pick = (kind: Pick, leave: Leave) => leave(() => jarvisPick(kind), false, true);

export function JarvisPreview({ leave }: { leave: Leave }) {
  const line = useJarvisLine();
  return <div className="core-ccj">
    <div className="core-ccj-say">
      <JarvisMark />
      <p className="core-ccj-bubble">{line ?? t("Ask me for a game, sir.")}</p>
    </div>
    <div className="core-ccj-picks">
      {PICKS.map((item) => <button key={item.id} type="button" data-cc-widget-control={"jarvis:" + item.id}
        onClick={() => pick(item.id, leave)}>{t(item.label)}</button>)}
    </div>
  </div>;
}

export function JarvisPage({ back, leave, priority }: { back: () => void; leave: Leave; priority: number }) {
  const line = useJarvisLine();
  return <CorePanel title="Jarvis" back={back} priority={priority} sections={[{
    id: "picks", title: t("Ask Jarvis"),
    content: <div className="core-ccj-say is-page"><JarvisMark /><p className="core-ccj-bubble">{line ?? t("Ask me for a game, sir.")}</p></div>,
    rows: PICKS.map((item) => ({ id: item.id, kind: "action" as const, label: t(item.label), run: () => pick(item.id, leave) })),
  }]} />;
}
