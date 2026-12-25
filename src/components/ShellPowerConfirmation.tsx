import { t } from "../i18n";
import { requestShellPowerAction } from "../shellPower";
import { ActionConfirmation } from "./ActionConfirmation";
import { usePowerWarning } from "../eternal/resume/powerGuard"; // Core 2.2.0

export const SYSTEM_POWER_ACTIONS = {
  sleep: { id: "system-sleep", label: "Sleep", title: "Put the PC to sleep?", confirm: "Sleep",
    description: "The PC goes to sleep. When it wakes, Aster is where you left it.", icon: "moon" },
  restart: { id: "system-restart", label: "Restart the system", title: "Restart the system?", confirm: "Restart",
    description: "Restart Windows after saving Aster’s settings.", icon: "rotate-clockwise" },
  shutdown: { id: "system-shutdown", label: "Shut down the system", title: "Shut down the system?", confirm: "Power off",
    description: "Shut down Windows after saving Aster’s settings.", icon: "power" },
  quit: { id: "system-quit", label: "Quit Aster", title: "Quit Aster?", confirm: "Exit",
    description: "Close Aster and leave Windows running.", icon: "logout" },
} as const;

export type SystemPowerAction = keyof typeof SYSTEM_POWER_ACTIONS;

export function ShellPowerConfirmation({ action, close, onConfirm, priority }: {
  action: SystemPowerAction; close: () => void; onConfirm?: () => void; priority: number;
}) {
  const copy = SYSTEM_POWER_ACTIONS[action];
  const core = usePowerWarning(action); // Core 2.2.0: a suspended game is named, and the buttons say the choice
  return <ActionConfirmation title={core?.title ?? t(copy.title)} confirmLabel={core?.confirm ?? t(copy.confirm)} danger={action !== "sleep"} showCancel priority={priority}
    description={core?.description ?? t(copy.description)} cancelLabel={core?.cancel}
    close={close} confirm={() => { close(); onConfirm?.(); requestShellPowerAction(action, !!core); }} />;
}
