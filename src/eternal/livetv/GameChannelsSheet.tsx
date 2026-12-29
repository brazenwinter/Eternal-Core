// Core 3.4.0 (board M34Live, "X: every channel with this game"): best first, with how Core found each one and what it knows of
// it. A watches that one (and Core remembers the pick); "Shows another game" leaves a channel out of this game. The pins that
// X used to open come last.
import { t } from "../../i18n";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { useEternal } from "../settings";
import { candidateLines, FOUND_LABEL } from "./bestMatch";
import type { LiveChannel } from "./liveTvData";
import { heading, type SportsItem } from "./sports";
import { markWrong } from "./watchMemory";

export function GameChannelsSheet({ item, active, onClose, onWatch, onPin, watching, priority, extraRows }: {
  item: SportsItem | null; active: boolean; onClose: () => void; onWatch: (item: SportsItem, pick: LiveChannel) => void; onPin?: () => void;
  /** While a channel plays: its key (marked "Playing"), so "Shows another game" names it. */
  watching?: string; priority?: number;
  /** Rows of the player's own (score timing), under the channels. */
  extraRows?: SheetRow[];
}) {
  const learned = useEternal("liveTvLearned");
  useEternal("scoreDelayByChannel"); // the score timing row's value
  const rows: SheetRow[] = (item?.candidates ?? []).map((candidate, index) => {
    const lines = candidateLines(candidate, learned[candidate.channel.key]);
    const tags = [index === 0 && !candidate.left ? t("Best match") : "", t(FOUND_LABEL[candidate.found])].filter(Boolean).join(" · ");
    return {
      id: candidate.channel.key, label: candidate.channel.name,
      sub: [t(lines.quality), lines.history ? t(lines.history) : ""].filter(Boolean).join(" · "),
      value: candidate.channel.key === watching ? t("Playing") : tags,
      icon: SHEET_ICONS.play, disabled: candidate.channel.key === watching,
      run: () => { if (item) onWatch(item, candidate.channel); },
    };
  });
  const extra: SheetRow[] = [];
  if (item && watching) extra.push({ id: "wrong", label: t("This channel shows another game"), sub: t("Left out of this game, and the next one plays"),
    icon: SHEET_ICONS.close, run: () => {
      markWrong(item.key, watching);
      const next = item.candidates.find((candidate) => candidate.channel.key !== watching && !candidate.left);
      if (next) onWatch(item, next.channel); else onClose();
    } });
  if (extraRows) extra.push(...extraRows);
  if (onPin) extra.push({ id: "pin", label: t("Pin a team or the league"), sub: t("Pinned teams and leagues come first in Sports."), icon: SHEET_ICONS.pin, chevron: true, run: onPin });
  return <OptionsSheet open={!!item && active} title={t("Channels with this game")} context={item ? heading(item) : undefined} priority={priority}
    onClose={onClose} sections={[{ rows }, ...(extra.length ? [{ rows: extra }] : [])]}
    note={t("Best first, with how Core found each one. If one shows the wrong game, say so here and it’s left out.")} />;
}
