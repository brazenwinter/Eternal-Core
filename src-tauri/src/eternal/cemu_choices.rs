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

/// Pure: a pack's choices, as (category, names, the one it starts with), with nothing chosen yet.
#[cfg(test)]
fn presets(rules: &str) -> Vec<(String, Vec<String>, String)> { presets_with(rules, &|_| None) }

#[derive(Default)]
struct Preset { name: String, category: String, default: bool, condition: Option<String>, vars: Vec<(String, f64)> }

/// Pure: a pack's choices, as (category, names, the one it starts with), given what settings.xml has chosen per category.
/// Core 3.4.0 (his 26 Dec ask): a preset that depends on another choice (`condition = $mode == 2`) is offered when its
/// condition holds for the choices made, the way Cemu itself lists them, and such a category is listed under the one it
/// depends on (FPS++'s FPS Limit under Mode). A condition Core can't read still leaves its category out.
fn presets_with(rules: &str, chosen: &dyn Fn(&str) -> Option<String>) -> Vec<(String, Vec<String>, String)> {
    let mut list: Vec<Preset> = Vec::new();
    let mut defaults: Vec<(String, f64)> = Vec::new();
    let mut block: Option<Preset> = None;
    let mut in_default = false;
    for line in rules.lines() {
        let line = line.trim();
        if line.starts_with('#') { continue; }
        let line = line.split(" #").next().unwrap_or_default().trim();
        if line.starts_with('[') {
            if let Some(done) = block.take() { if !done.name.is_empty() { list.push(done); } }
            in_default = line.eq_ignore_ascii_case("[Default]");
            if line.eq_ignore_ascii_case("[Preset]") { block = Some(Preset::default()); }
            continue;
        }
        let Some((key, value)) = line.split_once('=') else { continue };
        let (key, value) = (key.trim(), value.trim().trim_matches('"').trim());
        if let Some(var) = key.strip_prefix('$') {
            let var = var.split(':').next().unwrap_or(var).trim().to_ascii_lowercase();
            if let Ok(number) = value.parse::<f64>() {
                if in_default { defaults.push((var, number)); } else if let Some(block) = block.as_mut() { block.vars.push((var, number)); }
            }
            continue;
        }
        let Some(block) = block.as_mut() else { continue };
        match key.to_ascii_lowercase().as_str() {
            "name" => block.name = value.to_owned(),
            "category" => block.category = value.to_owned(),
            "default" => block.default = value == "1" || value.eq_ignore_ascii_case("true"),
            "condition" => block.condition = Some(value.to_owned()),
            _ => {}
        }
    }
    if let Some(done) = block.take() { if !done.name.is_empty() { list.push(done); } }
    let mut categories: Vec<String> = Vec::new();
    for preset in &list { if !categories.contains(&preset.category) { categories.push(preset.category.clone()); } }
    let mut env: std::collections::HashMap<String, f64> = defaults.into_iter().collect();
    // One category's pick: settings' choice where offered, else the marked default, else the first offered.
    let pick = |category: &str, env: &std::collections::HashMap<String, f64>| -> Option<(Vec<String>, String, Vec<(String, f64)>)> {
        let mut offered: Vec<&Preset> = Vec::new();
        for preset in list.iter().filter(|preset| preset.category == category) {
            let on = match &preset.condition { None => true, Some(condition) => condition_holds(condition, env)? };
            if on && !offered.iter().any(|known| known.name == preset.name) { offered.push(preset); }
        }
        let names: Vec<String> = offered.iter().map(|preset| preset.name.clone()).collect();
        let by_choice = chosen(category).and_then(|value| offered.iter().find(|preset| preset.name == value).copied());
        let picked = by_choice.or_else(|| offered.iter().find(|preset| preset.default).copied()).or_else(|| offered.first().copied())?;
        Some((names, picked.name.clone(), picked.vars.clone()))
    };
    // Choices with no conditions set their variables first; then every category is read in order.
    for category in categories.iter().filter(|category| list.iter().all(|preset| preset.category != **category || preset.condition.is_none())) {
        if let Some((_, _, vars)) = pick(category, &env) { env.extend(vars); }
    }
    let mut out: Vec<(String, Vec<String>, String, Vec<String>)> = Vec::new();
    for category in &categories {
        let Some((names, first, vars)) = pick(category, &env) else { continue };
        env.extend(vars);
        let depends: Vec<String> = list.iter().filter(|preset| preset.category == *category)
            .filter_map(|preset| preset.condition.as_deref()).flat_map(condition_vars).collect();
        out.push((category.clone(), names, first, depends));
    }
    // A dependent category goes right under the last category whose presets set what it depends on.
    let defines = |category: &str, var: &str| list.iter().any(|preset| preset.category == category && preset.vars.iter().any(|(name, _)| name == var));
    let mut ordered: Vec<(String, Vec<String>, String, Vec<String>)> = Vec::new();
    let mut waiting: Vec<(String, Vec<String>, String, Vec<String>)> = Vec::new();
    for entry in out {
        if entry.3.is_empty() { ordered.push(entry); } else { waiting.push(entry); }
    }
    for entry in waiting {
        let anchor = ordered.iter().rposition(|known| entry.3.iter().any(|var| defines(&known.0, var)));
        match anchor {
            Some(at) => {
                let mut at = at + 1;
                while at < ordered.len() && !ordered[at].3.is_empty() { at += 1; }
                ordered.insert(at, entry);
            }
            None => ordered.push(entry),
        }
    }
    ordered.into_iter().filter(|(_, names, ..)| names.len() > 1).map(|(category, names, first, _)| (category, names, first)).collect()
}

/// The variables a condition reads (`$mode`).
fn condition_vars(condition: &str) -> Vec<String> {
    condition.split(|c: char| !(c.is_alphanumeric() || c == '_' || c == '$')).filter_map(|word| word.strip_prefix('$'))
        .map(str::to_ascii_lowercase).collect()
}

/// Pure: a preset's condition for these variables: comparisons joined by && and ||, with brackets. None when it can't be
/// read (or names a variable no choice sets).
fn condition_holds(condition: &str, env: &std::collections::HashMap<String, f64>) -> Option<bool> {
    let mut tokens: Vec<String> = Vec::new();
    let chars: Vec<char> = condition.chars().collect();
    let mut at = 0;
    while at < chars.len() {
        let c = chars[at];
        if c.is_whitespace() { at += 1; continue; }
        let two: String = chars[at..(at + 2).min(chars.len())].iter().collect();
        if ["==", "!=", ">=", "<=", "&&", "||"].contains(&two.as_str()) { tokens.push(two); at += 2; continue; }
        if "<>()".contains(c) { tokens.push(c.to_string()); at += 1; continue; }
        let begin = at;
        while at < chars.len() && (chars[at].is_alphanumeric() || "._$-".contains(chars[at])) { at += 1; }
        if at == begin { return None; }
        tokens.push(chars[begin..at].iter().collect());
    }
    let mut position = 0;
    let value = or(&tokens, &mut position, env)?;
    (position == tokens.len()).then_some(value != 0.0)
}

fn or(tokens: &[String], at: &mut usize, env: &std::collections::HashMap<String, f64>) -> Option<f64> {
    let mut value = and(tokens, at, env)?;
    while tokens.get(*at).is_some_and(|token| token == "||") { *at += 1; let next = and(tokens, at, env)?; value = f64::from(value != 0.0 || next != 0.0); }
    Some(value)
}

fn and(tokens: &[String], at: &mut usize, env: &std::collections::HashMap<String, f64>) -> Option<f64> {
    let mut value = compare(tokens, at, env)?;
    while tokens.get(*at).is_some_and(|token| token == "&&") { *at += 1; let next = compare(tokens, at, env)?; value = f64::from(value != 0.0 && next != 0.0); }
    Some(value)
}

fn compare(tokens: &[String], at: &mut usize, env: &std::collections::HashMap<String, f64>) -> Option<f64> {
    let left = term(tokens, at, env)?;
    let Some(op) = tokens.get(*at).filter(|token| ["==", "!=", ">=", "<=", ">", "<"].contains(&token.as_str())).cloned() else { return Some(left) };
    *at += 1;
    let right = term(tokens, at, env)?;
    let close = (left - right).abs() < 1e-9;
    Some(f64::from(match op.as_str() { "==" => close, "!=" => !close, ">=" => left >= right || close, "<=" => left <= right || close, ">" => left > right && !close, _ => left < right && !close }))
}

fn term(tokens: &[String], at: &mut usize, env: &std::collections::HashMap<String, f64>) -> Option<f64> {
    let token = tokens.get(*at)?.clone();
    *at += 1;
    if token == "(" {
        let value = or(tokens, at, env)?;
        if tokens.get(*at).map(String::as_str) != Some(")") { return None; }
        *at += 1;
        return Some(value);
    }
    if let Some(var) = token.strip_prefix('$') { return env.get(&var.to_ascii_lowercase()).copied(); }
    token.parse().ok()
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
        let picked = |category: &str| preset_rows(row).find(|preset| child_text(*preset, "category") == category)
            .map(|preset| child_text(preset, "preset").to_owned());
        for (category, options, first) in presets_with(&rules, &picked) {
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
    fn a_choice_that_depends_on_another_is_offered_under_it_when_it_holds() {
        let rules = "[Default]\n$mode = 0\n[Preset]\nname = Simple\ncategory = Mode\n$mode = 0\n[Preset]\nname = Advanced\ncategory = Mode\n$mode = 2\n\
            [Preset]\nname = Low\ncategory = Other\n[Preset]\nname = High\ncategory = Other\n\
            [Preset]\nname = 60FPS\ncategory = FPS Limit\ncondition = $mode == 2\n[Preset]\nname = 120FPS\ncategory = FPS Limit\ncondition = ($mode >= 1) && $mode != 5\n";
        let simple = presets_with(rules, &|_| None);
        assert_eq!(simple.iter().map(|(category, ..)| category.as_str()).collect::<Vec<_>>(), ["Mode", "Other"]);
        let advanced = presets_with(rules, &|category| (category == "Mode").then(|| "Advanced".to_owned()));
        assert_eq!(advanced.iter().map(|(category, ..)| category.as_str()).collect::<Vec<_>>(), ["Mode", "FPS Limit", "Other"]);
        assert_eq!(advanced[1].1, vec!["60FPS".to_owned(), "120FPS".to_owned()]);
        let env = std::collections::HashMap::from([("mode".to_owned(), 2.0)]);
        assert_eq!(condition_holds("$mode == 2 || $x == 1", &env), None, "an unknown variable");
        assert_eq!(condition_holds("$Mode == 2", &env), Some(true));
        assert_eq!(condition_holds("$mode < 2", &env), Some(false));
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
