//! Core 4.0.0 (guide slice, board M40Guide): RetroAchievements' guides for the monitor's Guide page.
//!
//! The guides are the wiki of github.com/RetroAchievements/guides (GPL-3.0, about 450 Markdown pages). Core reads one
//! page at a time from GitHub's raw wiki address when he opens it, and keeps a copy in Core's own folder
//! (`<Core>\Guides\RetroAchievements`, core_folders::root(), never OneDrive) so the page opens again without the network.
//! A copy older than a week is read again; when GitHub doesn't answer, the copy is used as it is. Which page goes with a
//! game is decided in the front end (src/eternal/guides/raMatch.ts) from an index of page names built at build time
//! (scripts/eternal/ra_guides_index.mjs). Pictures in a guide stay where they are hosted: nothing here fetches them.
//! Every page shown names its author and links to the page (the front end reads the author from the page's Credits).

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::{Duration, SystemTime};

const LIMIT: usize = 2 * 1024 * 1024;
const FRESH: Duration = Duration::from_secs(7 * 24 * 3600);
const RAW: &str = "https://raw.githubusercontent.com/wiki/RetroAchievements/guides/";
/// The page people open in a browser (the link every guide shows).
pub const WIKI: &str = "https://github.com/RetroAchievements/guides/wiki/";

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .user_agent(concat!("Core/", env!("CARGO_PKG_VERSION"), " (guides on the second screen)"))
    .timeout(Duration::from_secs(20))
    .build()
    .unwrap_or_default());

fn log(message: &str) { crate::log::info(&format!("[core:guide] {message}")); }

/// One guide page as Markdown, and where it came from.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RaPage {
    pub name: String,
    pub text: String,
    /// The page on GitHub, for the credit line.
    pub link: String,
    /// When the copy was read from GitHub (Unix seconds).
    pub read_at: u64,
    /// True when GitHub didn't answer and an older copy is shown.
    pub stale: bool,
}

/// A wiki page name as the index has it: plain text, no folders, no "..", nothing hidden, at most 200 characters.
pub fn valid_name(name: &str) -> bool {
    let length = name.chars().count();
    (1..=200).contains(&length) && !name.starts_with('.') && !name.starts_with('_') && !name.contains("..")
        && !name.chars().any(|ch| ch.is_control() || matches!(ch, '/' | '\\' | '?' | '#' | '%' | '<' | '>' | '"' | '|' | '*'))
}

fn encode(name: &str) -> String {
    percent_encoding::utf8_percent_encode(name, percent_encoding::NON_ALPHANUMERIC).to_string()
        // GitHub's wiki addresses keep these as they are.
        .replace("%2D", "-").replace("%2E", ".").replace("%5F", "_").replace("%28", "(").replace("%29", ")")
}

/// GitHub's raw Markdown for a wiki page.
pub fn raw_url(name: &str) -> String { format!("{RAW}{}.md", encode(name)) }
/// The page in a browser.
pub fn page_url(name: &str) -> String { format!("{WIKI}{}", encode(name)) }

/// A short, stable file name for a page's copy (FNV-1a of the name: page names hold any letters, files shouldn't).
pub fn cache_name(name: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in name.as_bytes() { hash ^= u64::from(*byte); hash = hash.wrapping_mul(0x0100_0000_01b3); }
    format!("{hash:016x}.md")
}

/// The guides' folder under Core's own folder (never OneDrive: core_folders::root() refuses it).
pub fn cache_dir_in(root: &Path) -> PathBuf { root.join("Guides").join("RetroAchievements") }

fn cache_dir() -> Option<PathBuf> {
    let root = super::core_folders::root()?;
    let dir = cache_dir_in(&root);
    (!super::core_folders::is_onedrive(&dir)).then_some(dir)
}

/// Whether a copy this old is still used without asking GitHub.
pub fn fresh(age: Duration) -> bool { age < FRESH }

fn now() -> u64 { SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|since| since.as_secs()).unwrap_or(0) }

/// A copy on disk: its text and when it was written.
fn read_copy(path: &Path) -> Option<(String, u64, Duration)> {
    let meta = std::fs::metadata(path).ok()?;
    let modified = meta.modified().ok()?;
    let text = std::fs::read_to_string(path).ok().filter(|text| !text.trim().is_empty())?;
    let at = modified.duration_since(SystemTime::UNIX_EPOCH).map(|since| since.as_secs()).unwrap_or(0);
    Some((text, at, SystemTime::now().duration_since(modified).unwrap_or_default()))
}

/// Writes a copy through a temporary file; never an empty page over a full one.
pub fn write_copy(path: &Path, text: &str) -> Result<(), String> {
    if text.trim().is_empty() { return Err("an empty page never replaces a copy".into()); }
    if super::core_folders::is_onedrive(path) { return Err("that folder is in OneDrive".into()); }
    if let Some(parent) = path.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
    let temp = path.with_extension("md.tmp");
    std::fs::write(&temp, text).map_err(|error| error.to_string())?;
    std::fs::rename(&temp, path).map_err(|error| error.to_string())
}

async fn fetch(name: &str) -> Result<String, String> {
    let response = CLIENT.get(raw_url(name)).send().await.map_err(|_| "GitHub didn't answer".to_string())?;
    if !response.status().is_success() { return Err(format!("GitHub answered {}", response.status().as_u16())); }
    let bytes = response.bytes().await.map_err(|_| "The guide didn't finish loading".to_string())?;
    if bytes.len() > LIMIT { return Err("The guide is too large".into()); }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    if text.trim().is_empty() { return Err("The guide is empty".into()); }
    Ok(text)
}

/// One guide page: the copy when it is fresh, else GitHub's (and the copy is renewed), else the old copy.
pub async fn page(name: &str, refresh: bool) -> Result<RaPage, String> {
    if !valid_name(name) { return Err("Not a guide".into()); }
    let path = cache_dir().map(|dir| dir.join(cache_name(name)));
    let copy = path.as_deref().and_then(read_copy);
    if let Some((text, at, age)) = &copy {
        if !refresh && fresh(*age) {
            return Ok(RaPage { name: name.into(), text: text.clone(), link: page_url(name), read_at: *at, stale: false });
        }
    }
    match fetch(name).await {
        Ok(text) => {
            if let Some(path) = &path {
                if let Err(error) = write_copy(path, &text) { log(&format!("keeping a copy of a guide failed: {error}")); }
            }
            log(&format!("read a guide from GitHub ({} KB)", text.len() / 1024));
            Ok(RaPage { name: name.into(), text, link: page_url(name), read_at: now(), stale: false })
        }
        Err(error) => match copy {
            Some((text, at, _)) => {
                log(&format!("GitHub didn't give the guide ({error}): showing the copy from before"));
                Ok(RaPage { name: name.into(), text, link: page_url(name), read_at: at, stale: true })
            }
            None => { log(&format!("guide not read: {error}")); Err(error) }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_plain_and_addresses_are_githubs() {
        assert!(valid_name("Okami-(PlayStation-2)"));
        assert!(valid_name("Final-Fantasy-XII:-International-Zodiac-Job-System-(PS2)"));
        assert!(!valid_name("../secret"));
        assert!(!valid_name("folder/page"));
        assert!(!valid_name("_Sidebar"));
        assert!(!valid_name(""));
        assert_eq!(raw_url("Okami-(PlayStation-2)"), "https://raw.githubusercontent.com/wiki/RetroAchievements/guides/Okami-(PlayStation-2).md");
        assert!(raw_url("Pokémon XD").starts_with("https://raw.githubusercontent.com/wiki/RetroAchievements/guides/Pok%C3%A9mon%20XD"));
        assert_eq!(page_url("Okami-(PlayStation-2)"), "https://github.com/RetroAchievements/guides/wiki/Okami-(PlayStation-2)");
    }

    #[test]
    fn copies_live_in_cores_folder_and_never_in_onedrive() {
        let dir = cache_dir_in(Path::new(r"C:\Users\v\AppData\Local\Core"));
        assert!(dir.ends_with(Path::new("Guides").join("RetroAchievements")));
        assert!(!super::super::core_folders::in_onedrive(&dir, &[]));
        // A path in OneDrive is refused before anything is written.
        let one = std::env::temp_dir().join("OneDrive").join("Core-guide-test").join("a.md");
        assert!(write_copy(&one, "text").is_err());
        assert_eq!(cache_name("Okami"), cache_name("Okami"));
        assert_ne!(cache_name("Okami"), cache_name("Okami-(PlayStation-2)"));
        assert!(cache_name("Pokémon/..").ends_with(".md") && !cache_name("a/b").contains('/'));
    }

    #[test]
    fn a_copy_is_renewed_after_a_week_and_never_emptied() {
        assert!(fresh(Duration::from_secs(3600)));
        assert!(!fresh(Duration::from_secs(8 * 24 * 3600)));
        let dir = std::env::temp_dir().join(format!("core-guide-test-{}", std::process::id()));
        let path = dir.join(cache_name("Okami"));
        write_copy(&path, "# Okami\nText").unwrap();
        assert!(write_copy(&path, "  ").is_err());
        assert_eq!(read_copy(&path).map(|(text, _, _)| text).as_deref(), Some("# Okami\nText"));
        write_copy(&path, "# Okami\nNewer").unwrap();
        assert_eq!(read_copy(&path).map(|(text, _, _)| text).as_deref(), Some("# Okami\nNewer"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
