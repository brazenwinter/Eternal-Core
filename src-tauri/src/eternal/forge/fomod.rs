//! A mod's own installer (FOMOD, fomod\ModuleConfig.xml): read once into steps the wizard shows (board M2Fomod),
//! then the picks turned into files. LB/RB move between steps, A picks, Y installs with the current picks.

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Installer {
    pub name: String,
    pub image: Option<String>,
    pub steps: Vec<Step>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub name: String,
    /// Shown only when these flags are set (all, or any when `visible_any`).
    pub visible: Vec<FlagNeed>,
    pub visible_any: bool,
    pub groups: Vec<Group>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub name: String,
    /// SelectExactlyOne | SelectAtMostOne | SelectAtLeastOne | SelectAll | SelectAny
    pub kind: String,
    pub options: Vec<Choice>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    pub name: String,
    pub description: String,
    pub image: Option<String>,
    /// Required | Recommended | Optional | NotUsable | CouldBeUsable
    pub kind: String,
    pub flags: Vec<(String, String)>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct FlagNeed { pub flag: String, pub value: String }

/// One pick: step, group and option, by their places in the lists.
#[derive(Deserialize, Clone, Copy, Debug)]
pub struct Pick { pub step: usize, pub group: usize, pub option: usize }

fn decode(bytes: &[u8]) -> String {
    let text = if bytes.starts_with(&[0xFF, 0xFE]) {
        let units: Vec<u16> = bytes[2..].chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]])).collect();
        String::from_utf16_lossy(&units)
    } else if bytes.starts_with(&[0xFE, 0xFF]) {
        let units: Vec<u16> = bytes[2..].chunks_exact(2).map(|pair| u16::from_be_bytes([pair[0], pair[1]])).collect();
        String::from_utf16_lossy(&units)
    } else {
        String::from_utf8_lossy(bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes)).into_owned()
    };
    // roxmltree won't take a declaration that claims another encoding than the text it's given.
    let trimmed = text.trim_start();
    if trimmed.starts_with("<?xml") {
        if let Some(end) = trimmed.find("?>") { return trimmed[end + 2..].to_owned(); }
    }
    text
}

/// The folder holding `fomod\ModuleConfig.xml`, when the mod has an installer.
pub fn find(unpacked: &Path) -> Option<PathBuf> {
    let fomod = super::archive::find_folder(unpacked, "fomod")?;
    let config = std::fs::read_dir(&fomod).ok()?.flatten().find(|entry| entry.file_name().to_string_lossy().eq_ignore_ascii_case("moduleconfig.xml"))?;
    let _ = config;
    fomod.parent().map(Path::to_path_buf)
}

fn config_text(base: &Path) -> Result<String, String> {
    let fomod = super::archive::find_folder(base, "fomod").ok_or("No installer")?;
    let file = std::fs::read_dir(&fomod).map_err(|error| error.to_string())?.flatten()
        .find(|entry| entry.file_name().to_string_lossy().eq_ignore_ascii_case("moduleconfig.xml")).ok_or("No installer")?;
    let bytes = std::fs::read(file.path()).map_err(|error| error.to_string())?;
    if bytes.len() > 8 * 1024 * 1024 { return Err("The mod's installer is too large to read".into()); }
    Ok(decode(&bytes))
}

fn child<'a>(node: roxmltree::Node<'a, 'a>, name: &str) -> Option<roxmltree::Node<'a, 'a>> {
    node.children().find(|child| child.is_element() && child.tag_name().name().eq_ignore_ascii_case(name))
}
fn kids<'a>(node: roxmltree::Node<'a, 'a>, name: &'a str) -> impl Iterator<Item = roxmltree::Node<'a, 'a>> + 'a {
    node.children().filter(move |child| child.is_element() && child.tag_name().name().eq_ignore_ascii_case(name))
}
fn attr(node: roxmltree::Node, name: &str) -> String { node.attribute(name).unwrap_or("").to_owned() }

fn image(base: &Path, rel: &str) -> Option<String> {
    let rel = rel.replace('\\', "/");
    let path = super::places::join(base, super::places::clean_rel(&rel)?.as_str());
    let bytes = std::fs::read(&path).ok().filter(|bytes| bytes.len() < 3 * 1024 * 1024)?;
    let mime = match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase().as_str() {
        "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "gif" => "image/gif", "webp" => "image/webp", "bmp" => "image/bmp", _ => return None,
    };
    Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

fn choice_kind(plugin: roxmltree::Node) -> String {
    let Some(descriptor) = child(plugin, "typeDescriptor") else { return "Optional".into() };
    if let Some(kind) = child(descriptor, "type") { return attr(kind, "name"); }
    if let Some(kind) = child(descriptor, "dependencyType").and_then(|dep| child(dep, "defaultType")) { return attr(kind, "name"); }
    "Optional".into()
}

fn sorted<'a>(nodes: Vec<roxmltree::Node<'a, 'a>>, order: &str, key: impl Fn(roxmltree::Node) -> String) -> Vec<roxmltree::Node<'a, 'a>> {
    let mut nodes = nodes;
    match order {
        "Ascending" => nodes.sort_by_key(|node| key(*node).to_lowercase()),
        "Descending" => { nodes.sort_by_key(|node| key(*node).to_lowercase()); nodes.reverse(); }
        _ => {}
    }
    nodes
}

fn flag_needs(node: roxmltree::Node) -> (Vec<FlagNeed>, bool) {
    let any = node.attribute("operator").is_some_and(|op| op.eq_ignore_ascii_case("Or"));
    let needs = kids(node, "flagDependency").map(|dep| FlagNeed { flag: attr(dep, "flag"), value: attr(dep, "value") }).collect();
    (needs, any)
}

/// The installer as the wizard shows it.
pub fn read(base: &Path) -> Result<Installer, String> {
    let text = config_text(base)?;
    let doc = roxmltree::Document::parse(&text).map_err(|_| "The mod's installer couldn't be read")?;
    let config = doc.root_element();
    let name = child(config, "moduleName").and_then(|node| node.text()).unwrap_or("").trim().to_owned();
    let header_image = child(config, "moduleImage").and_then(|node| image(base, &attr(node, "path")));
    let mut steps = Vec::new();
    if let Some(list) = child(config, "installSteps") {
        let order = attr(list, "order");
        for step in sorted(kids(list, "installStep").collect(), &order, |node| attr(node, "name")) {
            let (visible, visible_any) = child(step, "visible").map(flag_needs).unwrap_or_default();
            let mut groups = Vec::new();
            if let Some(group_list) = child(step, "optionalFileGroups") {
                let group_order = attr(group_list, "order");
                for group in sorted(kids(group_list, "group").collect(), &group_order, |node| attr(node, "name")) {
                    let mut options = Vec::new();
                    if let Some(plugins) = child(group, "plugins") {
                        let plugin_order = attr(plugins, "order");
                        for plugin in sorted(kids(plugins, "plugin").collect(), &plugin_order, |node| attr(node, "name")) {
                            options.push(Choice {
                                name: attr(plugin, "name"),
                                description: child(plugin, "description").and_then(|node| node.text()).unwrap_or("").trim().to_owned(),
                                image: child(plugin, "image").and_then(|node| image(base, &attr(node, "path"))),
                                kind: choice_kind(plugin),
                                flags: child(plugin, "conditionFlags").map(|flags| kids(flags, "flag")
                                    .map(|flag| (attr(flag, "name"), flag.text().unwrap_or("").trim().to_owned())).collect()).unwrap_or_default(),
                            });
                        }
                    }
                    groups.push(Group { name: attr(group, "name"), kind: attr(group, "type"), options });
                }
            }
            steps.push(Step { name: attr(step, "name"), visible, visible_any, groups });
        }
    }
    Ok(Installer { name, image: header_image, steps })
}

/// One `<file>` or `<folder>` entry, in priority order.
struct Entry { source: String, destination: String, folder: bool, priority: i64 }

fn entries(node: roxmltree::Node, out: &mut Vec<Entry>) {
    for item in node.children().filter(|child| child.is_element()) {
        let tag = item.tag_name().name().to_lowercase();
        if tag != "file" && tag != "folder" { continue; }
        out.push(Entry {
            source: attr(item, "source").replace('\\', "/"),
            destination: attr(item, "destination").replace('\\', "/"),
            folder: tag == "folder",
            priority: item.attribute("priority").and_then(|value| value.parse().ok()).unwrap_or(0),
        });
    }
}

fn met(node: roxmltree::Node, flags: &HashMap<String, String>, game_data: &Path) -> bool {
    let any = node.attribute("operator").is_some_and(|op| op.eq_ignore_ascii_case("Or"));
    let mut results = Vec::new();
    for dep in node.children().filter(|child| child.is_element()) {
        let tag = dep.tag_name().name().to_lowercase();
        let result = match tag.as_str() {
            "flagdependency" => flags.get(&attr(dep, "flag")).map(String::as_str).unwrap_or("") == attr(dep, "value"),
            "filedependency" => {
                let exists = super::places::clean_rel(&attr(dep, "file")).is_some_and(|rel| super::places::join(game_data, &rel).exists());
                match attr(dep, "state").as_str() { "Missing" => !exists, _ => exists }
            }
            "dependencies" => met(dep, flags, game_data),
            _ => true,
        };
        results.push(result);
    }
    if results.is_empty() { return true; }
    if any { results.iter().any(|r| *r) } else { results.iter().all(|r| *r) }
}

/// The files the picks install: (file in the unpacked folder, path relative to the mod's install folder).
pub fn files(base: &Path, picks: &[Pick], game_data: &Path) -> Result<Vec<(PathBuf, String)>, String> {
    let text = config_text(base)?;
    let doc = roxmltree::Document::parse(&text).map_err(|_| "The mod's installer couldn't be read")?;
    let config = doc.root_element();
    let mut chosen: Vec<Entry> = Vec::new();
    if let Some(required) = child(config, "requiredInstallFiles") { entries(required, &mut chosen); }
    let mut flags: HashMap<String, String> = HashMap::new();
    if let Some(list) = child(config, "installSteps") {
        let order = attr(list, "order");
        for (step_index, step) in sorted(kids(list, "installStep").collect(), &order, |node| attr(node, "name")).into_iter().enumerate() {
            if let Some(visible) = child(step, "visible") { if !met(visible, &flags, game_data) { continue; } }
            let Some(group_list) = child(step, "optionalFileGroups") else { continue };
            let group_order = attr(group_list, "order");
            for (group_index, group) in sorted(kids(group_list, "group").collect(), &group_order, |node| attr(node, "name")).into_iter().enumerate() {
                let Some(plugins) = child(group, "plugins") else { continue };
                let plugin_order = attr(plugins, "order");
                let all = attr(group, "type") == "SelectAll";
                for (option_index, plugin) in sorted(kids(plugins, "plugin").collect(), &plugin_order, |node| attr(node, "name")).into_iter().enumerate() {
                    let picked = all || choice_kind(plugin) == "Required"
                        || picks.iter().any(|pick| pick.step == step_index && pick.group == group_index && pick.option == option_index);
                    if !picked || choice_kind(plugin) == "NotUsable" { continue; }
                    if let Some(list) = child(plugin, "files") { entries(list, &mut chosen); }
                    if let Some(set) = child(plugin, "conditionFlags") {
                        for flag in kids(set, "flag") { flags.insert(attr(flag, "name"), flag.text().unwrap_or("").trim().to_owned()); }
                    }
                }
            }
        }
    }
    if let Some(conditional) = child(config, "conditionalFileInstalls").and_then(|node| child(node, "patterns")) {
        for pattern in kids(conditional, "pattern") {
            let ok = child(pattern, "dependencies").is_none_or(|deps| met(deps, &flags, game_data));
            if ok { if let Some(list) = child(pattern, "files") { entries(list, &mut chosen); } }
        }
    }
    // Higher priority wins: placed later.
    chosen.sort_by_key(|entry| entry.priority);
    let mut out: Vec<(PathBuf, String)> = Vec::new();
    for entry in chosen {
        let Some(source) = super::places::clean_rel(&entry.source).or_else(|| entry.folder.then(String::new)) else { continue };
        let source_path = if source.is_empty() { base.to_path_buf() } else { super::places::join(base, &source) };
        if entry.folder {
            for rel in super::places::files_under(&source_path) {
                let target = if entry.destination.trim_matches('/').is_empty() { rel.clone() } else { format!("{}/{rel}", entry.destination.trim_matches('/')) };
                if let Some(target) = super::places::clean_rel(&target) { out.retain(|(_, existing)| !existing.eq_ignore_ascii_case(&target)); out.push((super::places::join(&source_path, &rel), target)); }
            }
        } else if source_path.is_file() {
            let target = if entry.destination.trim_matches('/').is_empty() { source.clone() } else { entry.destination.trim_matches('/').to_owned() };
            if let Some(target) = super::places::clean_rel(&target) { out.retain(|(_, existing)| !existing.eq_ignore_ascii_case(&target)); out.push((source_path, target)); }
        }
    }
    if out.is_empty() { return Err("Those picks install nothing.".into()); }
    Ok(out)
}
