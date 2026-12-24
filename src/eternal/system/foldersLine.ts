// Core 3.2.0: the OneDrive refusal line in Core's words, for Aster's own screens (so the key stays one of Core's). folders.ts
// stays free of i18n so node's tests can load it.
import { t } from "../../i18n";
import { ONEDRIVE_REFUSED } from "./folders";

export function oneDriveRefused(): string { return t(ONEDRIVE_REFUSED); }
