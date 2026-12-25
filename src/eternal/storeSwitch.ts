// Core 3.3.0: Settings › Library › Stores that start off: one switch each for Ubisoft and EA, both off at first. Off, nothing of
// the store shows or runs; on, it is back as it was (src-tauri/src/eternal/store_switch.rs has the whole rule). Applied at once.
import { api, isTauri } from "../api";
import { t } from "../i18n";
import { rescanFresh, saveSettings, useStore } from "../store";
import type { Settings } from "../types";
import { refreshDirect } from "./devices/directStores";
import { WHOLE_STORES, withoutHidden, type WholeStore } from "./storeSwitchRules";

let turns = 0;
/** The switch: saved, then the list Core has, then a fresh scan with that store in it or not. */
async function setStoreSwitch(store: WholeStore, on: boolean) {
  const settings = useStore.getState().settings;
  if (!settings) return;
  const turn = ++turns;
  await saveSettings({ sources: { ...settings.sources, [store]: on } });
  const kept = withoutHidden(useStore.getState().settings?.sources, useStore.getState().installs);
  if (kept) useStore.setState({ installs: kept });
  await refreshDirect(); // Ubisoft's direct downloads and its sign-in come and go with it
  const games = await api.getLibrary(false);
  if (turn !== turns) return; // pressed again meanwhile
  useStore.setState({ games });
  if (on && isTauri) {
    // A download of its that rested while it was off.
    const list = await api.installs().catch(() => []);
    const back = list.filter((progress) => progress.id.startsWith(`${store}:`));
    if (back.length && turn === turns) useStore.setState((state) => ({ installs: { ...Object.fromEntries(back.map((progress) => [progress.id, progress])), ...state.installs } }));
  }
  await rescanFresh();
}

/** The rows (views/Settings.tsx, Library). The ids are Aster's, so its help and the search find them as before. */
export function storeSwitchRows(sources: Settings["sources"], change: (work: Promise<unknown>) => void) {
  return [
    { kind: "group" as const, label: t("Stores that start off") },
    ...WHOLE_STORES.map(([id, name]) => ({
      kind: "toggle" as const, id: `src-${id}`, icon: id, label: name, value: sources[id] === true,
      detail: sources[id] === true ? t("On: its library, sign-in and updates are there") : t("Off and hidden everywhere"),
      description: t("Off, its games, sign-in, downloads and updates are hidden and nothing of it runs. Nothing is deleted. A game from Steam, Epic or another store that needs {store} still installs and starts as before.", { store: name }),
      set: (on: boolean) => change(setStoreSwitch(id, on)),
    })),
  ];
}
