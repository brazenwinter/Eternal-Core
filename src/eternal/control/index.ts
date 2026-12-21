// Core Control in the main window (2.0.0): the route "control" opens its page, and "Show my controllers to every
// program" reaches Rust as soon as Core's settings have loaded and whenever it changes.
import { isTauri } from "../../api";
import { useStore } from "../../store";
import { controlShowAll } from "./api";
import { watchControlRoute } from "./open";

export function watchCoreControl() {
  watchControlRoute();
  if (!isTauri) return;
  let sent: boolean | null = null;
  const sync = () => {
    const settings = useStore.getState().settings;
    if (!settings) return; // never before settings load
    const on = settings.aster?.eternal?.controlShowAll ?? false;
    if (on === sent) return;
    sent = on;
    void controlShowAll(on).catch(() => { sent = null; });
  };
  sync();
  useStore.subscribe(sync);
}
