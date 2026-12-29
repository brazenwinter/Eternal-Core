//! ROM games in Forge (board M2ForgeRom): ROM patches (a patched copy in %LOCALAPPDATA%\Core\Forge\patched; Play
//! patched or Play original), Dolphin's Riivolution mods (started through Dolphin's own mod launch file, so the disc
//! stays as it is) and Eden's per-game mods folder. Texture packs and codes stay in the emulator's own engine
//! (emulation_textures.rs, game_enhancements.rs), shown on the same page. RomM is only ever read.

use super::jobs::Request;
use super::places;
use super::rompatch;
use super::store::{self, GameRec, ModFile, ModRec, RomPatch, MODDED, VANILLA};
use std::path::{Path, PathBuf};

fn is_patch(path: &Path) -> bool { rompatch::format_of(path).is_some() }

/// A 16-digit Switch title id (0100…) in a name.
fn title_id(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    (0..bytes.len().saturating_sub(15)).find_map(|start| {
        let slice = &bytes[start..start + 16];
        (slice.iter().all(|byte| byte.is_ascii_hexdigit()) && slice.starts_with(b"01")).then(|| String::from_utf8_lossy(slice).to_uppercase())
    })
}

fn eden_load() -> Option<PathBuf> { std::env::var_os("APPDATA").map(|dir| PathBuf::from(dir).join("eden").join("load")) }

/// Unpacked work folder → one ROM mod: (mod id, note).
pub fn install(request: &Request, work: &Path, staging: &Path) -> Result<(String, Option<String>), String> {
    let files = places::files_under(work);
    let platform = request.game.platform.clone().unwrap_or_default().to_lowercase();
    // Core 3.4.0 (code check note N1285): an update replaces the mod it updates (same id, same place in the profiles);
    // its files go in a folder of their own.
    let folder_id = places::new_id(&request.name);
    let mod_id = request.update_of.clone().unwrap_or_else(|| folder_id.clone());
    let staged = staging.join(&folder_id);
    let (place, kept, note) = if let Some(patch_rel) = files.iter().find(|rel| is_patch(&places::join(work, rel))) {
        let from = places::join(work, patch_rel);
        let name = from.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "patch".into());
        let to = staged.join(&name);
        std::fs::create_dir_all(&staged).map_err(|error| error.to_string())?;
        std::fs::rename(&from, &to).or_else(|_| std::fs::copy(&from, &to).map(|_| ())).map_err(|error| error.to_string())?;
        let format = rompatch::format_of(&to).map(rompatch::name).unwrap_or("patch");
        let note = if rompatch::wanted_crc(&to).is_none() && request.crc32.is_none() {
            Some("This patch carries no checksum and the page gave none, so Forge can't check your ROM first.".to_owned())
        } else { None };
        ("rom-patch", vec![ModFile { rel: name, size: std::fs::metadata(&to).map(|m| m.len()).unwrap_or(0), hash: None }], note.or(Some(format!("{format} patch ready."))))
    } else if platform.contains("wii") && files.iter().any(|rel| rel.to_lowercase().contains("riivolution/") && rel.to_lowercase().ends_with(".xml")) {
        let root = super::archive::find_folder(work, "riivolution").and_then(|dir| dir.parent().map(Path::to_path_buf)).unwrap_or_else(|| work.to_path_buf());
        let target = places::riivolution().join(&folder_id);
        let mut kept = Vec::new();
        for rel in places::files_under(&root) {
            let to = places::join(&target, &rel);
            if let Some(parent) = to.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
            std::fs::rename(places::join(&root, &rel), &to).or_else(|_| std::fs::copy(places::join(&root, &rel), &to).map(|_| ())).map_err(|error| error.to_string())?;
            kept.push(ModFile { rel, size: 0, hash: None });
        }
        ("riivolution", kept, Some("Riivolution mod ready. Dolphin loads it at start; the disc is never changed.".to_owned()))
    } else if platform.contains("switch") {
        let id = files.iter().find_map(|rel| title_id(rel)).or_else(|| request.game.rom.as_deref().and_then(title_id))
            .ok_or("Forge couldn't tell which Switch game this is for: the mod or the ROM's name needs its title id (0100…).")?;
        let mut kept = Vec::new();
        let root = super::archive::unwrap_single(work);
        // Eden expects <title id>/<mod name>/{romfs,exefs}; keep what the mod already has under its title id.
        let inner = super::archive::find_folder(&root, &id).unwrap_or(root.clone());
        let mod_root = if super::archive::find_folder(&inner, "romfs").is_some() || super::archive::find_folder(&inner, "exefs").is_some() {
            if inner.join("romfs").is_dir() || inner.join("exefs").is_dir() { inner.clone() } else { super::archive::unwrap_single(&inner) }
        } else { inner.clone() };
        for rel in places::files_under(&mod_root) {
            let to = places::join(&staged, &format!("{id}/{}/{rel}", places::safe_name(&request.name)));
            if let Some(parent) = to.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
            std::fs::rename(places::join(&mod_root, &rel), &to).or_else(|_| std::fs::copy(places::join(&mod_root, &rel), &to).map(|_| ())).map_err(|error| error.to_string())?;
            kept.push(ModFile { rel: format!("{id}/{}/{rel}", places::safe_name(&request.name)), size: 0, hash: None });
        }
        ("eden", kept, Some("Eden mod ready. It goes in Eden's mods folder for this game.".to_owned()))
    } else {
        return Err("Forge found no ROM patch, Riivolution mod or Switch mod in that download.".into());
    };
    let record = ModRec {
        id: mod_id.clone(), name: request.name.clone(), version: request.version.clone(), author: request.author.clone(), category: request.category.clone(),
        source: request.source.clone(), source_ref: store::SourceRef { package: Some(request.id.clone()).filter(|id| !id.is_empty()), page: request.page.clone(), ..Default::default() },
        kind: "files".into(), place: place.into(), staged: folder_id.clone(), files: kept, added_at: places::now(),
        patch: (place == "rom-patch").then(|| RomPatch { format: "".into(), crc32: request.crc32.clone(), matches: None }), ..Default::default()
    };
    let mut replaced: Option<PathBuf> = None;
    let (_, notes) = super::game::change(&request.game, "a ROM mod added", |game| {
        if let Some(index) = request.update_of.as_deref().and_then(|old| game.mods.iter().position(|entry| entry.id == old)) {
            let old = game.mods[index].clone();
            replaced = Some(if old.place == "riivolution" { places::riivolution().join(&old.staged) } else { game.staging().join(&old.staged) });
            let mut updated = record.clone();
            updated.added_at = old.added_at;
            game.mods[index] = updated;
            if place == "rom-patch" { game.rom_choice = Some("patched".into()); }
            return Ok(());
        }
        game.mods.push(record.clone());
        let target = if game.active == VANILLA { MODDED.to_owned() } else { game.active.clone() };
        if let Some(profile) = game.profiles.iter_mut().find(|profile| profile.name == target) { profile.enabled.push(mod_id.clone()); }
        if place == "rom-patch" { game.rom_choice = Some("patched".into()); }
        Ok(())
    })?;
    if let Some(folder) = replaced.filter(|_| !notes.iter().any(|n| n == "waiting")) { let _ = places::to_recycle_bin(&[folder]); }
    let extra = notes.into_iter().filter(|n| n != "waiting").collect::<Vec<_>>().join(" ");
    Ok((mod_id, note.map(|note| if extra.is_empty() { note } else { format!("{note} {extra}") })))
}

/// The emulator's own tool for unpacking a compressed disc, when it's on this PC.
fn tool(name: &str) -> Option<PathBuf> {
    let mut places_to_look: Vec<PathBuf> = Vec::new();
    if let Some(path) = std::env::var_os("PATH") { places_to_look.extend(std::env::split_paths(&path).map(|dir| dir.join(name))); }
    for program in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Some(dir) = std::env::var_os(program).map(PathBuf::from) { places_to_look.push(dir.join("Dolphin").join(name)); places_to_look.push(dir.join("Dolphin-x64").join(name)); }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) { places_to_look.push(local.join("Programs").join("Dolphin").join(name)); }
    places_to_look.into_iter().find(|path| path.is_file())
}

/// A plain disc image to patch: the ROM itself, or a copy unpacked with the emulator's own tool (rvz, chd).
fn plain_image(rom: &Path, work: &Path) -> Result<(PathBuf, bool), String> {
    let ext = rom.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let (program, args): (&str, Vec<String>) = match ext.as_str() {
        "rvz" | "wia" | "gcz" => ("DolphinTool.exe", vec!["convert".into(), "-i".into(), rom.to_string_lossy().into_owned(), "-o".into(), work.join("disc.iso").to_string_lossy().into_owned(), "-f".into(), "iso".into()]),
        "chd" => ("chdman.exe", vec!["extractcd".into(), "-i".into(), rom.to_string_lossy().into_owned(), "-o".into(), work.join("disc.cue").to_string_lossy().into_owned()]),
        _ => return Ok((rom.to_path_buf(), false)),
    };
    let exe = tool(program).ok_or_else(|| format!("This disc is compressed ({ext}), and unpacking it needs {program}, which isn't on this PC. Forge didn't patch it."))?;
    std::fs::create_dir_all(work).map_err(|error| error.to_string())?;
    let mut command = std::process::Command::new(exe);
    command.args(&args).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; command.creation_flags(0x0800_0000); }
    let status = command.status().map_err(|error| error.to_string())?;
    if !status.success() { return Err(format!("{program} couldn't unpack the disc")); }
    let image = if ext == "chd" { work.join("disc.bin") } else { work.join("disc.iso") };
    if !image.is_file() { return Err(format!("{program} didn't leave a disc image")); }
    Ok((image, true))
}

/// Builds the patched copy from the enabled patches, in order; links or unlinks Eden mods.
pub fn apply(game: &mut GameRec) -> Result<Vec<String>, String> {
    let mut notes = Vec::new();
    let enabled = game.enabled();
    let staging = game.staging();
    // Eden: placed into Eden's load folder while on, taken out while off.
    if let Some(load) = eden_load() {
        // Core 3.4.0 (code check note N0100): two mods can share a path (the same name). Off mods' files go first, never a
        // path an enabled mod uses; then the enabled ones in order, a later one replacing what isn't its own file.
        let used: std::collections::HashSet<String> = game.mods.iter().filter(|entry| entry.place == "eden" && enabled.contains(&entry.id))
            .flat_map(|entry| entry.files.iter().map(|file| places::key(&file.rel))).collect();
        for entry in game.mods.iter().filter(|entry| entry.place == "eden" && !enabled.contains(&entry.id)) {
            for file in entry.files.iter().filter(|file| !used.contains(&places::key(&file.rel))) {
                let target = places::join(&load, &file.rel);
                if target.is_file() { let _ = std::fs::remove_file(&target); }
            }
        }
        for entry in game.mods.iter().filter(|entry| entry.place == "eden" && enabled.contains(&entry.id)) {
            for file in &entry.files {
                let target = places::join(&load, &file.rel);
                let staged = places::join(&staging.join(&entry.staged), &file.rel);
                if !staged.is_file() { continue; }
                if target.exists() {
                    if super::deploy::same_file(&target, &staged) == Some(true) { continue; }
                    let _ = std::fs::remove_file(&target);
                }
                if let Some(parent) = target.parent() { let _ = std::fs::create_dir_all(parent); }
                if std::fs::hard_link(&staged, &target).is_err() { let _ = std::fs::copy(&staged, &target); }
            }
        }
    }
    let patches: Vec<ModRec> = game.mods.iter().filter(|entry| entry.place == "rom-patch" && enabled.contains(&entry.id)).cloned().collect();
    if patches.is_empty() { game.rom_patched = None; return Ok(notes); }
    let rom = PathBuf::from(game.rom.clone().ok_or("Forge doesn't know where this game's ROM is")?);
    if !rom.is_file() { return Err("The ROM isn't on this PC".into()); }
    let work = places::patched().join("_work").join(places::safe_name(&game.name));
    // Core 3.4.0 (code check notes N0098, N1286): Forge's own work folder starts empty (chdman won't write over a disc
    // left from a failed try) and goes again whether the patching worked or not.
    let _ = std::fs::remove_dir_all(&work);
    let result = build_patched(game, &patches, &rom, &work, &staging, &mut notes);
    let _ = std::fs::remove_dir_all(&work);
    let current = result?;
    game.rom_patched = Some(current.to_string_lossy().into_owned());
    if game.rom_choice.is_none() { game.rom_choice = Some("patched".into()); }
    Ok(notes)
}

fn build_patched(game: &mut GameRec, patches: &[ModRec], rom: &Path, work: &Path, staging: &Path, notes: &mut Vec<String>) -> Result<PathBuf, String> {
    let (mut current, _unpacked) = plain_image(rom, work)?;
    let out_dir = places::patched().join(places::safe_name(&game.name));
    let ext = current.extension().and_then(|e| e.to_str()).unwrap_or("bin").to_owned();
    let stem = rom.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "game".into());
    let mut step_files: Vec<PathBuf> = Vec::new();
    for (index, entry) in patches.iter().enumerate() {
        let Some(file) = entry.files.first() else { continue };
        let patch = places::join(&staging.join(&entry.staged), &file.rel);
        let last = index + 1 == patches.len();
        let out = if last { out_dir.join(format!("{stem} (patched).{ext}")) } else { work.join(format!("step{index}.{ext}")) };
        if let Some(parent) = out.parent() { let _ = std::fs::create_dir_all(parent); }
        // Note N0099: a second patch made for the original ROM can't go on top of the first: said as such, not as a wrong ROM.
        let checked = rompatch::apply(&current, &patch, &out, entry.patch.as_ref().and_then(|p| p.crc32.as_deref()))
            .map_err(|error| if index > 0 { format!("{} can't be combined with the patch before it (it's made for the original ROM). Turn the other patch off and try again.", entry.name) } else { error })?;
        if let Some(record) = game.mods.iter_mut().find(|m| m.id == entry.id) {
            let format = rompatch::format_of(&patch).map(rompatch::name).unwrap_or("").to_owned();
            record.patch = Some(RomPatch { format, crc32: record.patch.as_ref().and_then(|p| p.crc32.clone()), matches: Some(checked) });
        }
        if !checked && index == 0 { notes.push(format!("{}: no checksum to check your ROM against.", entry.name)); }
        if !last { step_files.push(out.clone()); }
        current = out;
    }
    // Discs Forge unpacked to patch, and the steps between patches, are Forge's own: gone once the copy is made.
    for file in step_files { let _ = std::fs::remove_file(file); }
    Ok(current)
}

/// Dolphin's mod launch file for the Riivolution mods that are on (every option at its first choice).
fn riivolution_descriptor(game: &GameRec, base: &str) -> Option<PathBuf> {
    let enabled = game.enabled();
    let mut patches = Vec::new();
    for entry in game.mods.iter().filter(|entry| entry.place == "riivolution" && enabled.contains(&entry.id)) {
        let root = places::riivolution().join(&entry.staged);
        for file in entry.files.iter().filter(|file| file.rel.to_lowercase().starts_with("riivolution/") && file.rel.to_lowercase().ends_with(".xml")) {
            let xml = places::join(&root, &file.rel);
            let text = std::fs::read_to_string(&xml).unwrap_or_default();
            let mut options = Vec::new();
            if let Ok(doc) = roxmltree::Document::parse(&text) {
                for section in doc.descendants().filter(|node| node.has_tag_name("section")) {
                    for option in section.children().filter(|node| node.has_tag_name("option")) {
                        options.push(serde_json::json!({ "section-name": section.attribute("name").unwrap_or(""),
                            "option-name": option.attribute("name").unwrap_or(""), "choice": 1 }));
                    }
                }
            }
            patches.push(serde_json::json!({ "xml": xml.to_string_lossy(), "root": root.to_string_lossy(), "options": options }));
        }
    }
    if patches.is_empty() { return None; }
    let descriptor = serde_json::json!({ "type": "dolphin-game-mod-descriptor", "version": 1, "base-file": base, "riivolution": { "patches": patches } });
    let path = places::riivolution().join(format!("{}.json", places::safe_name(&game.name)));
    std::fs::create_dir_all(places::riivolution()).ok()?;
    std::fs::write(&path, serde_json::to_vec_pretty(&descriptor).ok()?).ok()?;
    Some(path)
}

/// The file the emulator should start for this game: the patched copy (Play patched), Dolphin's mod launch file
/// when Riivolution mods are on, or the ROM itself. Called by Aster's launcher (one `Core:` line in emulators.rs).
pub fn for_launch(game_id: &str, rom: &str) -> String {
    let Ok(Some(game)) = store::read(|db| db.games.get(game_id).cloned()) else { return rom.to_owned() };
    let base = match (&game.rom_patched, game.rom_choice.as_deref()) {
        (Some(patched), Some("patched")) if Path::new(patched).is_file() => patched.clone(),
        _ => rom.to_owned(),
    };
    if let Some(descriptor) = riivolution_descriptor(&game, &base) { return descriptor.to_string_lossy().into_owned(); }
    if base != rom { crate::log::info("[core] forge: starting the patched copy"); }
    base
}
