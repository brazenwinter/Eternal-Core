import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useRef } from "react";
import { t } from "../i18n";
import { Layer, useInput } from "../input";
import { useOptiScaler } from "../optiScaler";
import { useStore } from "../store";
import { AsterIcon } from "./AsterIcon";
import { AsterLoader } from "./AsterLoader";
import { backdropDismiss } from "./backdropDismiss";
import { Img } from "./Img";
import { PanelList, type PanelRow } from "./PanelList";
import "./curtain-backdrop.css";

/** Settings › Video › Games with OptiScaler: every compatible game with its own switch, in the card of the Texture Packs. */
export function OptiScalerManager({ onClose }: { onClose: () => void }) {
  const { overview, issue, allow } = useOptiScaler(true);
  const library = useStore((state) => state.games);
  const changing = useRef(new Set<string>());
  const reduced = useReducedMotion();
  const present = useIsPresent();
  const loading = overview ? overview.reading && !overview.games.length : !issue;
  useInput((action) => action === "b" ? onClose() : "silent", Layer.modal, loading && present);

  const cover = (id: string) => {
    const game = library.find((item) => item.id === id);
    return <span className="texture-manager-cover" aria-hidden="true">
      <Img srcs={game ? [...game.art.squareCover ?? [], ...game.art.cover] : []} cacheLocalCover tilePreview lazy fallback={<AsterIcon name="photo" />} />
    </span>;
  };
  const toggle = async (id: string, on: boolean) => {
    // Two quick presses would write one answer over the other.
    if (changing.current.has(id)) return;
    changing.current.add(id);
    try { await allow(id, on); } finally { changing.current.delete(id); }
  };
  const rows: PanelRow[] = overview?.games.length ? overview.games.map(({ id, name, on }) => ({
    id: "opti:" + id, label: name, leading: cover(id), checked: on, hint: "Change",
    value: <span className={`switch${on ? " on" : ""}`} aria-hidden="true"><span /></span>, run: () => void toggle(id, !on),
  })) : [{ id: "empty", label: issue || t("No installed game can use OptiScaler"), leading: <AsterIcon name="photo" />, readOnly: true }];
  const title = t("Games with OptiScaler");

  return <motion.div className="curtain-backdrop-overlay texture-manager-overlay" {...backdropDismiss(onClose)} inert={!present}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? .12 : .2 }}>
    <motion.section className="curtain-backdrop-popin texture-manager-popin" role="dialog" aria-modal="true" aria-label={title}
      initial={reduced ? false : { scale: .97 }} animate={{ scale: 1 }} transition={{ duration: .24, ease: [.2, .78, .26, 1] }}>
      {/* Andrea, 28 Dec: the eye waits beside the title while more games are being found. */}
      <header className="texture-manager-title">
        <AnimatePresence initial={false} mode="popLayout">
          {overview?.reading && !loading && <motion.span key="reading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: reduced ? .12 : .24, ease: "easeOut" }}><AsterLoader size="1em" delay={0} /></motion.span>}
        </AnimatePresence>
        <motion.h2 layout={reduced ? false : "position"} transition={{ duration: .36, ease: [.16, 1, .3, 1] }}>{title}</motion.h2>
      </header>
      <div className="texture-manager-rows">
        {loading ? <AsterLoader variant="block" size="4.5rem" delay={0} />
          : <PanelList embedded title={title} rows={rows} themedScroll active={present} onClose={onClose} />}
      </div>
    </motion.section>
  </motion.div>;
}
