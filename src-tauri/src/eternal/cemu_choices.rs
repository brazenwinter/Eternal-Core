//! Core 3.3.0 (board T25Cheats, "Graphics packs"): the choices inside a Cemu graphics pack he turned on, such as its
//! resolution or frame rate. They come from the pack's own rules.txt on this PC (each `[Preset]` with a name and maybe a
//! category), and the one in use from Cemu's settings.xml (`<Preset><category/><preset/></Preset>` inside the pack's
//! `<Entry>`). Nothing is downloaded here, only Core's own Cemu is changed, and only while it's closed. Declared inside
//! cemu_graphics.rs, beside the pack list it reads.

use super::*;

/// One choice of one pack.
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    /// The pack's improvement id (its switch's).
    pub key: String,
    pub pack: String,
    /// The pack's own name for this choice, empty when it has only one.
    pub category: String,
    pub options: Vec<String>,
    pub value: String,
}

/// Pure: a pack's choices, as (category, names, the one it starts with). A category whose presets depend on another
/// choice (`condition`) is left out: which of them count can't be told from here.
fn presets(rules: &str) -> Vec<(String, Vec<String>, String)> {
    let mut found: Vec<(String, Vec<String>, String, bool)> = Vec::new();
    let mut block: Option<(String, String, bool, bool)> = None; // name, category, default, conditional
    let mut close = |block: &mut Option<(String, String, bool, bool)>| {
        let Some((name, category, default, conditional)) = block.take() else { return };
        if name.is_empty() { return; }
        let at = found.iter().position(|(known, ..)| *known == category).unwrap_or_else(|| {
            found.push((category.clone(), Vec::new(), String::new(), false));
            found.len() - 1
        });
        let entry = &mut found[at];
        entry.3 |= conditional;
        if entry.2.is_empty() || (default && !entry.1.is_empty()) { entry.2 = name.clone(); }
        if !entry.1.contains(&name) { entry.1.push(name); }
    };
    for line in rules.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            close(&mut block);
            if line.eq_ignore_ascii_case("[Preset]") { block = Some(Default::default()); }
            continue;
        }
        let (Some(block), Some((key, value))) = (block.as_mut(), line.split_once('=')) else { continue };
        let value = value.split(" #").next().unwrap_or(value).trim().trim_matches('"').trim();
        match key.trim().to_ascii_lowercase().as_str() {
            "name" => block.0 = value.to_owned(),
            "category" => block.1 = value.to_owned(),
            "default" => block.2 = value == "1" || value.eq_ignore_ascii_case("true"),
            "condition" => block.3 = true,
            _ => {}
        }
    }
    close(&mut block);
    drop(close);
    found.into_iter().filter(|(_, names, _, conditional)| names.len() > 1 && !conditional)
        .map(|(category, names, first, _)| (category, names, first)).collect()
}

fn child_text<'a>(node: roxmltree::Node<'a, 'a>, name: &str) -> &'a str {
    node.children().find(|child| child.has_tag_name(name)).and_then(|child| child.text()).unwrap_or_default().trim()
}

fn preset_rows<'a>(row: roxmltree::Node<'a, 'a>) -> impl Iterator<Item = roxmltree::Node<'a, 'a>> {
    row.children().filter(|child| child.has_tag_name("Preset"))
}

fn escaped(text: &str) -> String { text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;") }

/// Pure: settings.xml with this choice of this pack set. None when the pack isn't on there, or the file isn't clear.
fn chosen(text: &str, root: &Path, pack: &Pack, category: &str, value: &str) -> Option<String> {
    let doc = roxmltree::Document::parse(text).ok()?;
    let row = entry(config(&doc)?, root, pack)??;
    let line = format!("<Preset><category>{}</category><preset>{}</preset></Preset>", escaped(category), escaped(value));
    let mut same = preset_rows(row).filter(|preset| child_text(*preset, "category") == category);
    let mut next = text.to_owned();
    if let Some(preset) = same.next() {
        if same.next().is_some() { return None; }
        next.replace_range(preset.range(), &line);
    } else {
        let range = row.range();
        let body = &text[range.clone()];
        if body.ends_with("/>") { next.replace_range(range.end - 2..range.end, &format!(">{line}</Entry>")); }
        else { next.insert_str(range.start + body.rfind("</")?, &line); }
    }
    let after = roxmltree::Document::parse(&next).ok()?;
    let row = entry(config(&after)?, root, pack)??;
    let written = preset_rows(row).any(|preset| child_text(preset, "category") == category && child_text(preset, "preset") == value);
    written.then(|| next.clone())
}

fn list(game: &Game) -> Result<Vec<Choice>, String> {
    let Some(id) = title(&game.rom) else { return Ok(Vec::new()) };
    let Some(text) = read_optional(&game.root.join("settings.xml"))? else { return Ok(Vec::new()) };
    let doc = roxmltree::Document::parse(&text).map_err(|_| READ)?;
    let section = config(&doc).ok_or(READ)?;
    let mut out = Vec::new();
    for pack in PACKS.iter().filter(|pack| pack.ids.contains(&id)) {
        let path = game.root.join(pack.relative());
        if !ppsspp::safe_path(&path) || !path.is_file() { continue; }
        let Some(Some(row)) = entry(section, &game.root, pack) else { continue };
        if matches!(row.attribute("disabled"), Some("true" | "1")) { continue; }
        let Ok(Some(rules)) = read_optional(&path) else { continue };
        for (category, options, first) in presets(&rules) {
            let value = preset_rows(row).find(|preset| child_text(*preset, "category") == category)
                .map(|preset| child_text(preset, "preset").to_owned()).filter(|value| options.contains(value)).unwrap_or(first);
            out.push(Choice { key: pack.key(&id), pack: pack.name.clone(), category, options, value });
        }
    }
    Ok(out)
}

/// The choices of the packs that are on for this game. Reads this PC only.
pub(crate) async fn read(app: &tauri::AppHandle, id: &str) -> Result<Vec<Choice>, String> {
    let Some(game) = super::super::super::cemu_improvement_target(app, id) else { return Ok(Vec::new()) };
    tauri::async_runtime::spawn_blocking(move || list(&game)).await.map_err(|_| READ.to_owned())?
}

/// His choice, written into Cemu's settings (the first version of the file is kept beside it, as every switch does).
pub(crate) async fn choose(app: &tauri::AppHandle, id: &str, key: String, category: String, value: String) -> Result<(), String> {
    let game = super::super::super::cemu_improvement_target(app, id).ok_or(UNAVAILABLE)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = super::super::EDIT.lock().map_err(|_| WRITE)?;
        if super::super::managed_binary_running(&game.binary).map_err(|_| UNAVAILABLE)? { return Err(super::super::RUNNING.to_owned()); }
        if !list(&game)?.iter().any(|choice| choice.key == key && choice.category == category && choice.options.contains(&value)) {
            return Err(UNAVAILABLE.to_owned());
        }
        let title = title(&game.rom).ok_or(UNAVAILABLE)?;
        let pack = PACKS.iter().find(|pack| pack.ids.contains(&title) && pack.key(&title) == key).ok_or(UNAVAILABLE)?;
        let settings = game.root.join("settings.xml");
        let original = read_optional(&settings)?.ok_or(READ)?;
        let next = chosen(&original, &game.root, pack, &category, &value).ok_or(WRITE)?;
        write_game_config(&settings, Some(&original), &next)?;
        crate::log::info(&format!("[core:forge] Cemu pack choice set: {} › {}", pack.name, if category.is_empty() { "preset" } else { &category }));
        Ok(())
    }).await.map_err(|_| WRITE.to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;

    const RULES: &str = "[Definition]\ntitleIds = 1\nname = Graphics\n\n[Preset]\nname = 1280x720 (Default)\ncategory = TV Resolution\n$width = 1280\n\
        \n[Preset]\nname = \"3840x2160\"\ncategory = TV Resolution\ndefault = 1\n\n[Preset]\ncategory = Aspect\nname = Only one\n\
        \n[Preset]\nname = A\ncategory = Extra\ncondition = $x == 1\n[Preset]\nname = B\ncategory = Extra\n[TextureRedefine]\nname = no\n";

    #[test]
    fn a_packs_choices_come_from_its_own_file() {
        assert_eq!(presets(RULES), vec![("TV Resolution".to_owned(), vec!["1280x720 (Default)".to_owned(), "3840x2160".to_owned()], "3840x2160".to_owned())]);
        let plain = "[Preset]\nname = 30FPS\n[Preset]\nname = 60FPS\n";
        assert_eq!(presets(plain), vec![(String::new(), vec!["30FPS".to_owned(), "60FPS".to_owned()], "30FPS".to_owned())]);
        assert!(presets("[Definition]\nname = x\n").is_empty());
    }

    #[test]
    fn a_choice_changes_only_its_own_line() {
        let pack = PACKS.iter().find(|pack| pack.name == "FPS++").unwrap();
        let root = Path::new("portable");
        let on = edit("<content><fullscreen>true</fullscreen><GraphicPack/></content>", root, pack, true).unwrap();
        let first = chosen(&on, root, pack, "FPS Limit", "60FPS & up").unwrap();
        assert!(first.contains("<Preset><category>FPS Limit</category><preset>60FPS &amp; up</preset></Preset>"));
        assert!(first.contains("<fullscreen>true</fullscreen>"));
        let other = chosen(&first, root, pack, "Mode", "Advanced").unwrap();
        let again = chosen(&other, root, pack, "FPS Limit", "120FPS").unwrap();
        assert!(again.contains("120FPS") && !again.contains("60FPS") && again.contains("<preset>Advanced</preset>"));
        assert_eq!(chosen("<content><GraphicPack/></content>", root, pack, "Mode", "x"), None, "the pack isn't on");
    }
}
