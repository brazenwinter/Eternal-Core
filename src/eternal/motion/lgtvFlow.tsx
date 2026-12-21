// Core 2.0.0: Settings › Video › LG TV › Enter the TV's address. The typed address is paired like a TV the search
// found (the prompt shows on the TV). Mounted by one line in CoreSettings.tsx.
import { t } from "../../i18n";
import { TextPrompt } from "../../components/TextPrompt";
import { pairTypedAddress, useLgtv } from "./lgtv";

export function LgtvAddressFlow({ onClose }: { onClose: () => void }) {
  const known = useLgtv.getState().legacy?.address ?? "";
  return <TextPrompt title={t("The TV's address")} hint={t("Its IPv4 address, in the TV's settings under Network, for example 192.168.1.40. The TV then asks to pair.")}
    initial={known} maxLength={15}
    onDone={(value) => { onClose(); if (value?.trim()) void pairTypedAddress(value); }} />;
}
