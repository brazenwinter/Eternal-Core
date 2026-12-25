// Core 3.3.0: the drivers behind virtual controllers, in Settings › Controllers › Controller drivers. The owner's rule: no
// driver is installed without asking, and each can be taken out again.
// - Aster's two (components/ControllerDriverRows.tsx, controller_drivers.rs): A asks first, then Windows does; once there,
//   A offers to take it out.
// - Core Control's own two, put here by Core's setup: only to take out. Setup brings them back.
// src-tauri/src/eternal/driver_removal.rs does the removal and says what has to stay.
import { AnimatePresence } from "motion/react";
import { create } from "zustand";
import { isTauri } from "../../api";
import { installControllerDriver, refreshControllerDrivers, useControllerDrivers, type ControllerDriverId } from "../../controllerDrivers";
import { ActionConfirmation } from "../../components/ActionConfirmation";
import { errorText, t } from "../../i18n";
import { Layer } from "../../input";
import { toast, useStore } from "../../store";
import { core } from "../coreApi";
import { driverAsk, driverFlow, driverStays, type DriverId } from "./driverRules.ts";

type CoreDrivers = { hidhide: boolean; vigem: boolean; streamingHost: boolean };
type State = { own: CoreDrivers | null; removing: DriverId | null };
export const useCoreDrivers = create<State>(() => ({ own: null, removing: null }));

export async function refreshCoreDrivers() {
  if (!isTauri) return;
  const own = await core<CoreDrivers>("core_drivers").catch(() => null);
  if (own) useCoreDrivers.setState({ own });
}

const NAMES: Record<DriverId, string> = {
  "xbox-one": "Xbox One controller driver", "xbox-360": "Xbox 360 controller driver", hidhide: "HidHide", vigem: "ViGEmBus",
};
/** A suspended game is still in this list. */
const busyWithGames = () => useStore.getState().running.length > 0;

type AnyRow = { kind: string; id?: string; label?: string };
/** The rows of the group: Aster's own, asking first, then Core Control's two while they are on this PC. */
export function controllerDriverRows<R extends AnyRow>(aster: R[], setFlow: (flow: string) => void): R[] {
  const { own, removing } = useCoreDrivers.getState();
  const { drivers, progress } = useControllerDrivers.getState();
  const open = (id: DriverId, there: boolean) => () => {
    if (progress || removing) return;
    const stays = there ? driverStays(id, busyWithGames(), !!own?.streamingHost) : undefined;
    if (stays) return toast(t(stays), "info");
    setFlow(driverFlow(there ? "remove" : "add", id));
  };
  const offered = aster.map((row) => {
    const id = row.id?.replace("controller-driver-", "") as ControllerDriverId;
    const driver = drivers?.find((entry) => entry.id === id);
    if (!driver || driver.state === "restart" || progress?.id === id) return row;
    const there = driver.state === "installed";
    return { ...row, detail: removing === id ? t("Removing…") : there ? t("Installed. Open it to take it out") : t("Core asks before anything is installed"),
      run: open(id, there) };
  });
  const mine = (["hidhide", "vigem"] as const).filter((id) => own?.[id]).map((id) => ({
    kind: "button", id: `core-driver-${id}`, label: t(NAMES[id]), value: t("Installed"),
    detail: removing === id ? t("Removing…") : id === "hidhide" ? t("Core Control hides your real controllers from games with it")
      : t("Core Control's Xbox pad for games"),
    run: open(id, true),
  } as unknown as R));
  return [...offered, ...mine];
}

async function add(id: ControllerDriverId) {
  try {
    const restart = await installControllerDriver(id);
    toast(restart ? t("{driver} installed · restart the PC to finish", { driver: t(NAMES[id]) }) : t("{driver} installed", { driver: t(NAMES[id]) }), "good", "system");
  } catch (error) { toast(errorText(error), "warn", "system"); }
}

async function remove(id: DriverId) {
  if (useCoreDrivers.getState().removing) return;
  useCoreDrivers.setState({ removing: id });
  try {
    const restart = await core<boolean>("core_driver_remove", { id });
    toast(restart ? t("{driver} removed · restart the PC to finish", { driver: t(NAMES[id]) }) : t("{driver} removed", { driver: t(NAMES[id]) }), "good", "system");
  } catch (error) { toast(errorText(error), "warn", "system"); }
  finally {
    useCoreDrivers.setState({ removing: null });
    void refreshControllerDrivers();
    void refreshCoreDrivers();
  }
}

/** The question, before Windows' own. */
export function DriverFlow({ flow, onClose }: { flow: string; onClose: () => void }) {
  const ask = driverAsk(flow);
  return <AnimatePresence>{ask && <ActionConfirmation key={flow}
    title={t(ask.title)} description={t(ask.text)} confirmLabel={ask.adding ? t("Install") : t("Remove")} icon={ask.adding ? "check" : "trash"} danger={!ask.adding}
    initialAction={ask.adding ? "confirm" : "cancel"} priority={Layer.modal + 1} showCancel close={onClose}
    confirm={() => { onClose(); void (ask.adding ? add(ask.id as ControllerDriverId) : remove(ask.id)); }} />}</AnimatePresence>;
}
