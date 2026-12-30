// Core 4.0.0 (play slice, board M40Gauges): the one Settings row for Forza's gauges, under Settings › Video, shown only when
// Forza Horizon 6 is in the library. The port Core listens on (any but Forza's own 5200 to 5300), or Off.
import { t } from "../../i18n";
import { useStore } from "../../store";
import { eternalSettings, setEternal } from "../settings";
import { FORZA_PORTS, forzaPortAllowed, isForzaGauges } from "./forzaGame.ts";

type Row = { kind: "button"; id: string; label: string; detail?: string; value?: string; run: () => void;
  choices?: { selected: string; options: { id: string; label: string }[]; choose: (value: string) => void } };

export function forzaRows(): Row[] {
  if (!useStore.getState().games.some((game) => isForzaGauges(game.name))) return [];
  const port = eternalSettings().forzaPort;
  const on = typeof port === "number" && forzaPortAllowed(port);
  const ports = on && !FORZA_PORTS.includes(port) ? [port, ...FORZA_PORTS] : [...FORZA_PORTS];
  return [{
    kind: "button", id: "core-forza-port", label: t("Forza's gauges on the monitor"),
    detail: t("The port you set under Data Out in the game (HUD and Gameplay). Its own 5200 to 5300 can't be used."),
    value: on ? String(port) : t("Off"), run: () => {},
    choices: {
      selected: on ? String(port) : "off",
      options: [...ports.map((value) => ({ id: String(value), label: String(value) })), { id: "off", label: t("Off") }],
      choose: (value) => void setEternal({ forzaPort: value === "off" ? 0 : Number(value), forzaSeenPort: 0 }),
    },
  }];
}
