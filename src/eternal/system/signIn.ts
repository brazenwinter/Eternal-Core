// Core 3.5.0 (drawing 51, A13System): the words of Settings › Gaming Mode › Signing in, kept in Core's own folder (Aster's
// Settings.tsx shows them). All three switches come in off; the question says plainly what he gives up, Not now first.
import { t } from "../../i18n";

export const signInWords = {
  group: () => t("Signing in"),
  signIn: () => t("Sign in to Windows by itself"),
  signInOn: (account: string) => t("On: Windows opens {account} without the password", { account }),
  signInOther: (account: string) => t("Off. Windows signs in to {account} by itself today", { account }),
  signInOff: () => t("Off: Windows asks for your password, as today"),
  wake: () => t("Skip the password after sleep"),
  wakeNeeds: () => t("Needs the first switch"),
  wakeWindows: () => t("Windows decides this on this PC"),
  lock: () => t("Lock Windows when you leave for the desktop"),
  lockWith: () => t("Turns on with the first switch"),
  askTitle: () => t("Sign in without the password?"),
  askLines: () => [t("Anyone who turns on this PC gets into your account."), t("A program running as administrator could read the password."),
    t("Windows itself asks for it once. Core never sees it.")],
  turnOn: () => t("Turn it on"),
  notNow: () => t("Not now"),
};
