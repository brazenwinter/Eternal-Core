// Core 3.3.0: an Epic or GOG game whose save folder is in OneDrive (Windows' Documents, when OneDrive's folder backup holds it).
// Core never writes there (his rule), so its cloud saves don't sync. Rust says it once for each game (store_saves.rs
// `first_time_in_onedrive`); the notice is kept in Activities.
import { t } from "../../i18n";
import { reportProblem } from "../notices/problem";

export function savesInOneDrive(name: string, gameId: string): void {
  reportProblem({ area: "saves", gameId, what: t("Cloud saves for {name} don't sync", { name }),
    why: t("Its save folder is in OneDrive, where Core never writes. The saves here and in the cloud stay as they are. They sync again once OneDrive no longer backs up that folder") });
}
