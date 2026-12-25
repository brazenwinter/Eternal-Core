//! Core 3.1.0 (Mark III plan, emulation item 4): BIOS files from Vonn's own RomM, with one press. Never a public
//! collection: only the firmware his server lists for the console's platform (`GET /api/firmware?platform_id=`), each
//! downloaded (`/api/firmware/{id}/content/{name}`) into Core's BIOS folder (bios_folder.rs, the one folder Aster's sweep
//! copies into every emulator) and checked against RomM's hash (SHA-1, else CRC32). Then the sweep runs, so each
//! emulator gets its file where it looks. Core only reads from RomM.

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

fn log(message: &str) { crate::log::info(&format!("[core:romm] bios {message}")); }

/// What one press did.
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct BiosFetch {
    pub listed: usize,
    pub downloaded: usize,
    pub already: usize,
    pub unchecked: usize,
    pub failed: usize,
    /// The line the row shows afterwards.
    pub line: String,
}

/// One firmware file RomM lists: (id, file name, size, hashes). Files RomM marks missing from its disk are left out.
pub(crate) fn firmware_files(list: &Value) -> Vec<(u64, String, Option<u64>, super::romm_files::Hashes)> {
    list.as_array().into_iter().flatten().filter(|entry| entry.get("missing_from_fs").and_then(Value::as_bool) != Some(true))
        .filter_map(|entry| {
            let name = entry.get("file_name")?.as_str()?.to_string();
            super::romm::safe_name(&name)?;
            Some((entry.get("id")?.as_u64()?, name, entry.get("file_size_bytes").and_then(Value::as_u64), super::romm_files::Hashes::of(entry)))
        }).collect()
}

/// The row's line after a press (pure, tested).
pub(crate) fn summary(fetch: &BiosFetch, console: &str) -> String {
    match (fetch.listed, fetch.failed) {
        (0, _) => format!("Your RomM has no BIOS files for {console} yet"),
        (_, 0) if fetch.downloaded == 0 => "Already here from your RomM".into(),
        (_, 0) => format!("{} from your RomM, now with each emulator", if fetch.downloaded == 1 { "1 file".to_string() } else { format!("{} files", fetch.downloaded) }),
        (_, failed) => format!("{failed} of {} didn't come through. The log says why", fetch.listed),
    }
}

/// Fetches the console's BIOS files from his RomM into Core's BIOS folder, then hands them to every emulator.
pub async fn fetch(app: AppHandle, address: String, console: String) -> Result<BiosFetch, String> {
    let base = super::romm::server(&address)?;
    super::romm::authorization()?;
    // Core 3.3.0: every platform that is this console, with games on the server or not.
    let platforms = super::romm::platform_ids(&base, &console).await?;
    if platforms.is_empty() { return Err("Your RomM has no platform for that console".into()); }
    let mut files = Vec::new();
    for platform in platforms {
        let response = super::romm::client().get(format!("{base}/api/firmware")).query(&[("platform_id", platform.to_string())])
            .header("Authorization", super::romm::authorization()?).timeout(std::time::Duration::from_secs(30)).send().await
            .map_err(|_| "Couldn't reach your RomM server".to_string())?;
        if !response.status().is_success() { return Err(format!("RomM answered {}", response.status().as_u16())); }
        let list: Value = response.json().await.map_err(|_| "Couldn't read RomM's answer".to_string())?;
        for file in firmware_files(&list) {
            if !files.iter().any(|(_, name, ..): &(u64, String, Option<u64>, super::romm_files::Hashes)| *name == file.1) { files.push(file); }
        }
    }
    let settings = app.state::<crate::store::AppState>().user.lock().map(|user| user.settings.clone()).map_err(|_| "busy")?;
    let folder = crate::bios_folder::location(&settings);
    let mut result = BiosFetch { listed: files.len(), ..Default::default() };
    log(&format!("{console}: {} file(s) listed on the server", files.len()));
    for (id, name, size, hashes) in files {
        let target = folder.join(&name);
        let present = tokio::fs::metadata(&target).await.ok().filter(|meta| meta.is_file() && size.is_none_or(|size| meta.len() == size)).is_some();
        if present && super::romm_files::check(&target, &hashes).await.ok() == Some(super::romm_files::Check::Matched) {
            result.already += 1;
            continue;
        }
        let url = format!("{base}/api/firmware/{id}/content/{}", percent_encoding::utf8_percent_encode(&name, percent_encoding::NON_ALPHANUMERIC));
        match super::romm_files::fetch(&url, &target, size, &hashes, &format!("bios {id}"), &mut |_: u64| true).await {
            Ok(super::romm_files::Check::Unchecked) => { result.downloaded += 1; result.unchecked += 1; }
            Ok(_) => result.downloaded += 1,
            Err(error) => { result.failed += 1; log(&format!("{console}: file {id} not fetched: {error}")); }
        }
    }
    if result.downloaded > 0 {
        match crate::bios_folder::bios_folder_sweep(app.clone(), None).await {
            Ok(_) => log(&format!("{console}: handed to every emulator (BIOS folder sweep)")),
            Err(error) => log(&format!("{console}: the BIOS folder sweep didn't run: {error}")),
        }
    }
    let name = crate::emulation_catalog::console_by_id(&console).map_or(console.clone(), |found| super::romm::short_console(found.name).to_string());
    result.line = summary(&result, &name);
    log(&format!("{console}: {} downloaded ({} without a hash to check), {} already here, {} failed", result.downloaded, result.unchecked, result.already, result.failed));
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_present_safe_firmware_is_listed() {
        let list = json!([
            {"id": 1, "file_name": "scph5501.bin", "file_size_bytes": 524288, "sha1_hash": "B05DEF971D8EC59F346F2D9AC21FB742E3EB6917"},
            {"id": 2, "file_name": "gone.bin", "missing_from_fs": true},
            {"id": 3, "file_name": "../evil.bin"},
        ]);
        let files = firmware_files(&list);
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].1, "scph5501.bin");
        assert_eq!(files[0].3.sha1.as_deref(), Some("b05def971d8ec59f346f2d9ac21fb742e3eb6917"));
    }

    #[test]
    fn the_line_says_what_happened() {
        assert_eq!(summary(&BiosFetch::default(), "PlayStation"), "Your RomM has no BIOS files for PlayStation yet");
        assert_eq!(summary(&BiosFetch { listed: 2, already: 2, ..Default::default() }, "PS"), "Already here from your RomM");
        assert_eq!(summary(&BiosFetch { listed: 2, downloaded: 1, already: 1, ..Default::default() }, "PS"), "1 file from your RomM, now with each emulator");
        assert_eq!(summary(&BiosFetch { listed: 3, downloaded: 1, failed: 2, ..Default::default() }, "PS"), "2 of 3 didn't come through. The log says why");
    }
}
