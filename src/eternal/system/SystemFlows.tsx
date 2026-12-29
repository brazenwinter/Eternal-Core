// Core 1.4.0: the pages and prompts the system rows open (CoreSettings renders this for "core:sys:*" and "core:ha-*").
import { JarvisTilesFlow } from "../jarvis/TilesFlow"; // Core 2.5.0
import { WhatHomeMayAsk } from "../anywhere/WhatHomeMayAsk"; // Core 3.2.0
import { AnimatePresence } from "motion/react";
import { errorText, t } from "../../i18n";
import { toast } from "../../store";
import { TextPrompt } from "../../components/TextPrompt";
import { saveCoreSecret } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";
import { refreshBackups } from "./backup";
import { HealthPage } from "./HealthPage";
import { RestorePointsPage } from "./RestorePoints";
import { restartHomeAssistant, testHomeAssistant } from "./homeAssistant";
import { addHaEntity, validHaEntity } from "./haControl";
import { inOneDrive, ONEDRIVE_REFUSED } from "./folders"; // Core 3.2.0: never OneDrive

/** A full path on a drive (D:\Backups) or a network share (\\serverv3\backups). */
const fullPath = (text: string) => /^(?:[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/.test(text.trim()) && !/(^|[\\/])\.\.([\\/]|$)/.test(text);

export function SystemFlow({ flow, onClose }: { flow: string; onClose: () => void }) {
  if (flow === "core:ha-jarvis-tiles") return <JarvisTilesFlow onClose={onClose} />; // Core 2.5.0: the Jarvis widget's Home tiles
  if (flow === "core:ha-may-ask") return <AnimatePresence><WhatHomeMayAsk key="may-ask" onClose={onClose} /></AnimatePresence>; // Core 3.2.0
  if (flow === "core:sys:health" || flow === "core:sys:restore") {
    return <AnimatePresence>
      {flow === "core:sys:health" && <HealthPage key="health" onClose={onClose} />}
      {flow === "core:sys:restore" && <RestorePointsPage key="restore" onClose={onClose} />}
    </AnimatePresence>;
  }
  if (flow === "core:sys:backup-folder") {
    return <TextPrompt title={t("Where backups go")} hint={t("A folder on this PC or the home server, for example \\\\serverv3\\backups. Core makes a Core Backups folder inside it.")}
      initial={eternalSettings().backupFolder} onDone={(value) => {
        if (value === null) return onClose();
        const folder = value.trim();
        if (folder && !fullPath(folder)) { toast(t("That needs to be a full path, like D:\\Backups or \\\\server\\share"), "warn"); return; }
        if (folder && inOneDrive(folder)) { toast(t(ONEDRIVE_REFUSED), "warn"); return; } // 3.2.0: never OneDrive (his rule)
        void setEternal({ backupFolder: folder }).then(refreshBackups);
        onClose();
      }} />;
  }
  if (flow === "core:ha-url") {
    return <TextPrompt title={t("Home Assistant address")} hint={t("For example homeassistant.local:8123, or http://192.168.1.20:8123")}
      initial={eternalSettings().haUrl} onDone={(value) => {
        if (value === null) return onClose();
        void setEternal({ haUrl: value.trim().slice(0, 300) }).then(() => testHomeAssistant());
        onClose();
      }} />;
  }
  if (flow === "core:ha-entity") {
    return <TextPrompt title={t("Add a Home Assistant entity")}
      hint={t("Its entity id, like light.desk_lamp or script.bedtime. Find it in your Home Assistant under Developer tools › States.")}
      initial="" maxLength={80} onDone={(value) => {
        if (value === null) return onClose();
        const entity = value.trim().toLowerCase();
        if (!validHaEntity(entity)) { toast(t("That isn't an entity id. It looks like light.desk_lamp."), "warn"); return; }
        void addHaEntity(entity).then(() => toast(t("Added {entity}", { entity }), "good")).catch((error) => toast(errorText(error), "warn"));
        onClose();
      }} />;
  }
  if (flow === "core:ha-token") {
    return <TextPrompt title={t("Home Assistant access token")}
      hint={t("Make a long-lived access token on your Home Assistant profile page (Security). It's kept in Windows' Credential Manager and never shown again. Leave it empty to remove it.")}
      initial="" masked onDone={(value) => {
        if (value === null) return onClose();
        void saveCoreSecret("ha-token", value.trim()).then(() => { restartHomeAssistant(); return testHomeAssistant(); }).catch((error) => toast(errorText(error), "warn"));
        onClose();
      }} />;
  }
  return null;
}
