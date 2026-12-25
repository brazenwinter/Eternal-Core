// Core 3.3.0: the new Xbox sign-in (Aster 1.2) is the one Microsoft lists every bought game to. An older sign-in still
// works, without the games bought and never started: Settings › Accounts then has one quiet row under Xbox that offers
// signing in again. Nothing opens by itself (asterGuards.ts keeps Aster's own offer off). The old sign-in stays until the
// new one is in (src-tauri/src/accounts.rs `xbox_sign_in`).
import { create } from "zustand";
import { api } from "../../api";
import { errorText, t } from "../../i18n";
import { rescan, toast, useStore } from "../../store";

export const useXboxAgain = create<{ busy: boolean }>(() => ({ busy: false }));

async function signIn() {
  if (useXboxAgain.getState().busy) return;
  useXboxAgain.setState({ busy: true });
  try {
    const accounts = await api.xboxSignIn();
    useStore.setState({ accounts });
    // Microsoft may still answer with the older sign-in: the row stays, and says why it didn't help.
    if (accounts.xboxSignInAgain) toast(t("Microsoft used the older sign-in again, so your list stays as it was. Try again later."), "info", "system");
    else { toast(t("{service} connected", { service: "XBOX" }), "good"); rescan(true); }
  } catch (error) { toast(errorText(error), "warn"); }
  finally { useXboxAgain.setState({ busy: false }); }
}

/** The row, only while there is something to gain. */
export function xboxAgainRows() {
  const accounts = useStore.getState().accounts;
  if (!accounts?.xboxGamertag || !accounts.xboxSignInAgain) return [];
  const { busy } = useXboxAgain.getState();
  return [{ kind: "button" as const, id: "core-xbox-again", icon: "xbox" as const, label: t("Sign in to Xbox again"),
    detail: busy ? t("Finish signing in in the {service} window…", { service: "XBOX" })
      : t("Once more on Microsoft's page, and Core lists every PC game you bought, even the ones you never started"),
    run: () => void signIn() }];
}
