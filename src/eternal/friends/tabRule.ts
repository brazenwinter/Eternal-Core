// Core 3.3.0: when the Friends tab (Aster's Discord tab, renamed in Core's look) shows for someone who isn't on Discord:
// signed in to Steam or Xbox is enough, each unless its store is off in Settings. A leaf (no value imports), read by
// src/aster.ts through one hook.
import type { AccountsStatus, Settings } from "../../types";

export const steamFriendsOn = (settings: Settings | null | undefined, accounts: AccountsStatus | null | undefined) =>
  accounts?.steam?.connected === true && settings?.sources.steam !== false;
export const xboxFriendsOn = (settings: Settings | null | undefined, accounts: AccountsStatus | null | undefined) =>
  !!accounts?.xboxGamertag?.trim() && settings?.sources.xbox !== false;

export function coreFriendsTab(settings: Settings | null | undefined, accounts: AccountsStatus | null | undefined): boolean {
  if (settings?.aster?.eternal?.asterMode) return false;
  return steamFriendsOn(settings, accounts) || xboxFriendsOn(settings, accounts);
}
