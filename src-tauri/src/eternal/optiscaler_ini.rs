//! What Core writes into OptiScaler.ini (Core 3.3.0; the files and commands are in optiscaler.rs). Pure: text in, text out.
//!
//! - Every key and value name Core uses stands in the tables below and nowhere else. OptiScaler renames them between
//!   releases (0.9.0 split FGType into FGInput and FGOutput; its main branch turns fsr31 into ffx), so each has its names
//!   in order and Core writes the one that release's own ini lists in its comments.
//! - The ini that came with the installed release is the reference (`Reference`). A key it lacks, or a value it doesn't
//!   list, is not written: it comes back in `Outcome::missing`, for the log and for the player.
//! - The tests read optiscaler_v0.9.5.ini, a trimmed copy of the shipped one.

use super::optiscaler::Choice;

/// The names an upscaler has, in OptiScaler's order of APIs; in each, the first one the release lists is written.
struct Upscaler { id: &'static str, dx11: &'static [&'static str], dx12: &'static [&'static str], vulkan: &'static [&'static str] }

/// "_12" runs through DirectX 12: the only way to FSR 4 outside DirectX 12, and to XeSS on DirectX 11 without an Intel Arc.
const UPSCALERS: &[Upscaler] = &[
    Upscaler { id: "fsr31", dx11: &["fsr31_12", "ffx_12"], dx12: &["fsr31", "ffx"], vulkan: &["fsr31", "ffx"] },
    Upscaler { id: "fsr4", dx11: &["fsr31_12", "ffx_12"], dx12: &["fsr31", "ffx"], vulkan: &["fsr31_12", "ffx_12", "fsr31", "ffx"] },
    Upscaler { id: "xess", dx11: &["xess_12", "xess"], dx12: &["xess"], vulkan: &["xess"] },
    Upscaler { id: "dlss", dx11: &["dlss"], dx12: &["dlss"], vulkan: &["dlss"] },
];

/// A frame generation choice: 0.9.0's FGInput and FGOutput, FGType before that, and the DLLs it can't do without
/// (of each group one).
struct FrameGen { id: &'static str, input: &'static str, output: &'static str, before: &'static str, files: &'static [&'static [&'static str]] }

/// Input "upscaler" makes frames from what the game hands its upscaler, so it needs no frame generation of the game's own.
/// It is DirectX 12 only. A game with its own could use dlssg or fsrfg instead, but which one it really runs can't be
/// told from its files, so Core doesn't guess.
const FRAME_GEN: &[FrameGen] = &[
    FrameGen { id: "off", input: "nofg", output: "nofg", before: "nofg", files: &[] },
    FrameGen { id: "fsr", input: "upscaler", output: "fsrfg", before: "optifg",
        files: &[&["amd_fidelityfx_dx12.dll", "amd_fidelityfx_loader_dx12.dll"], &["amd_fidelityfx_framegeneration_dx12.dll"]] },
    FrameGen { id: "xess", input: "upscaler", output: "xefg", before: "xefg", files: &[&["libxess_fg.dll"], &["libxell.dll"]] },
];

const RATIOS: &[(&str, &str)] = &[("native", "1.0"), ("quality", "1.5"), ("balanced", "1.7"), ("performance", "2.0"), ("ultra", "3.0")];
const RATIO_KEYS: &[&str] = &["QualityRatioDLAA", "QualityRatioUltraQuality", "QualityRatioQuality", "QualityRatioBalanced",
    "QualityRatioPerformance", "QualityRatioUltraPerformance"];

const UPSCALER: &str = "the upscaler";
const FRAMES: &str = "frame generation";
const QUALITY: &str = "the picture quality";
const SHARPNESS: &str = "the sharpness";

/// Something the installed release doesn't take.
#[derive(Debug, PartialEq, Clone)]
pub struct Missing {
    /// "FrameGen.FGOutput=xefg"
    pub key: String,
    /// What the player asked for with it; None where nothing they chose is lost (log only).
    pub what: Option<&'static str>,
}

impl Missing {
    pub fn frame_gen_file(name: &str) -> Self { Self { key: name.to_string(), what: Some(FRAMES) } }
}

#[derive(Debug, PartialEq)]
pub struct Outcome { pub text: String, pub missing: Vec<Missing> }

/// The keys a release's ini has, each with the comment above it.
pub struct Reference(Vec<(String, String, String)>);

impl Reference {
    pub fn read(text: &str) -> Self {
        let (mut keys, mut section, mut comment) = (Vec::new(), String::new(), String::new());
        for line in text.lines().map(str::trim) {
            if let Some(name) = line.strip_prefix('[').and_then(|rest| rest.strip_suffix(']')) { section = name.to_lowercase(); comment.clear(); }
            else if let Some(words) = line.strip_prefix(';') { comment.push_str(&words.to_lowercase()); comment.push('\n'); }
            else {
                if let Some((key, _)) = line.split_once('=') { keys.push((section.clone(), key.trim().to_lowercase(), comment.clone())); }
                comment.clear();
            }
        }
        Self(keys)
    }

    fn comment(&self, section: &str, key: &str) -> Option<&str> {
        self.0.iter().find(|(s, k, _)| s.eq_ignore_ascii_case(section) && k.eq_ignore_ascii_case(key)).map(|(_, _, comment)| comment.as_str())
    }

    pub fn has(&self, section: &str, key: &str) -> bool { self.comment(section, key).is_some() }

    /// The first of `names` the release lists for the key. A key without a comment says nothing about its values: the first.
    fn listed<'a>(&self, section: &str, key: &str, names: &[&'a str]) -> Option<&'a str> {
        let comment = self.comment(section, key)?;
        if comment.is_empty() { return names.first().copied(); }
        let words: Vec<&str> = comment.split(|ch: char| !ch.is_ascii_alphanumeric() && ch != '_').collect();
        names.iter().find(|name| **name == "auto" || words.contains(name)).copied()
    }

    /// Before 0.9.0: one FGType, and Enabled under [OptiFG].
    fn one_frame_gen_key(&self) -> bool {
        self.has("FrameGen", "FGType") && !self.has("FrameGen", "FGInput") && !self.has("FrameGen", "FGOutput")
    }

    fn enabled_section(&self) -> &'static str { if self.one_frame_gen_key() && self.has("OptiFG", "Enabled") { "OptiFG" } else { "FrameGen" } }

    /// Keys of [FrameGen] that Core before 3.3.0 added where the release doesn't read them. By the release's other keys, so
    /// it also holds when the only ini to go by is the game's own, with Core's lines in it.
    fn stray(&self) -> Vec<&'static str> {
        [("FGType", !self.one_frame_gen_key()), ("Enabled", self.enabled_section() == "OptiFG")].into_iter().filter(|(_, stray)| *stray).map(|(key, _)| key).collect()
    }
}

fn section_lines(lines: &[String], section: &str) -> Option<std::ops::Range<usize>> {
    let header = format!("[{section}]");
    let start = lines.iter().position(|line| line.trim().eq_ignore_ascii_case(&header))? + 1;
    Some(start..lines.iter().skip(start).position(|line| line.trim_start().starts_with('[')).map_or(lines.len(), |at| start + at))
}

fn key_line(lines: &[String], section: &str, key: &str) -> Option<usize> {
    section_lines(lines, section)?.find(|at| lines[*at].split_once('=').is_some_and(|(name, _)| name.trim().eq_ignore_ascii_case(key)))
}

fn split(text: &str) -> Vec<String> { text.lines().map(str::to_string).collect() }
fn join(lines: &[String]) -> String { lines.join("\r\n") + "\r\n" }

/// The key's value; None when it isn't there or is "auto", which to OptiScaler is the same.
pub fn value(text: &str, section: &str, key: &str) -> Option<String> {
    let lines = split(text);
    let found = lines[key_line(&lines, section, key)?].split_once('=')?.1.trim().to_string();
    (!found.is_empty() && !found.eq_ignore_ascii_case("auto")).then_some(found)
}

/// Sets `key` in `[section]`, adding either when missing; everything else stays as it was.
pub fn set(text: &str, section: &str, key: &str, value: &str) -> String {
    let mut lines = split(text);
    let line = format!("{key}={value}");
    if let Some(at) = key_line(&lines, section, key) { lines[at] = line; }
    else if let Some(range) = section_lines(&lines, section) { lines.insert(range.end, line); }
    else {
        if lines.last().is_some_and(|last| !last.trim().is_empty()) { lines.push(String::new()); }
        lines.extend([format!("[{section}]"), line]);
    }
    join(&lines)
}

fn remove(text: &str, section: &str, key: &str) -> String {
    let mut lines = split(text);
    if let Some(at) = key_line(&lines, section, key) { lines.remove(at); }
    join(&lines)
}

/// Writes keys the reference knows and notes the ones it doesn't.
struct Writer<'a> { reference: &'a Reference, out: Outcome }

impl Writer<'_> {
    fn miss(&mut self, section: &str, key: &str, value: &str, what: Option<&'static str>) {
        self.out.missing.push(Missing { key: format!("{section}.{key}={value}"), what });
    }

    /// One of `names`, whichever the release lists.
    fn word(&mut self, section: &str, key: &str, names: &[&str], what: Option<&'static str>) {
        match self.reference.listed(section, key, names) {
            Some(name) => self.out.text = set(&self.out.text, section, key, name),
            None if names[0] == "auto" => {} // what a missing key means anyway
            None => self.miss(section, key, names[0], what),
        }
    }

    fn number(&mut self, section: &str, key: &str, value: &str, what: &'static str) {
        if self.reference.has(section, key) { self.out.text = set(&self.out.text, section, key, value); }
        else { self.miss(section, key, value, Some(what)); }
    }

    fn frame_gen(&mut self, id: &str) {
        let wanted = FRAME_GEN.iter().find(|entry| entry.id == id).unwrap_or(&FRAME_GEN[0]);
        let keys = |entry: &FrameGen| if self.reference.one_frame_gen_key() { vec![("FGType", entry.before)] } else { vec![("FGInput", entry.input), ("FGOutput", entry.output)] };
        let unknown: Vec<_> = keys(wanted).into_iter().filter(|(key, name)| self.reference.listed("FrameGen", key, &[*name]).is_none()).collect();
        // A choice the release doesn't have leaves none on, never the one before it.
        let used = if unknown.is_empty() { wanted } else { &FRAME_GEN[0] };
        let writes = keys(used);
        for (key, name) in unknown { self.miss("FrameGen", key, name, Some(FRAMES)); }
        let was_fsr = value(&self.out.text, "FrameGen", "FGOutput").is_some_and(|now| now.eq_ignore_ascii_case("fsrfg"))
            || value(&self.out.text, "FrameGen", "FGType").is_some_and(|now| now.eq_ignore_ascii_case("optifg"));
        for (key, name) in writes {
            if self.reference.listed("FrameGen", key, &[name]).is_some() { self.out.text = set(&self.out.text, "FrameGen", key, name); }
        }
        let on = if used.id == "off" { "false" } else { "true" };
        self.word(self.reference.enabled_section(), "Enabled", &[on], Some(FRAMES));
        self.hud(used.id, was_fsr);
        self.leftovers();
    }

    /// FSR's frames smear the game's HUD without HUDFix (OptiScaler's own ini and README). Switched on with it and back to
    /// auto after it; a "false" the player set in OptiScaler's menu stays.
    fn hud(&mut self, id: &str, was_fsr: bool) {
        let now = value(&self.out.text, "OptiFG", "HUDFix").map(|now| now.to_lowercase());
        if id == "fsr" && now.is_none() { self.word("OptiFG", "HUDFix", &["true"], None); }
        if id != "fsr" && was_fsr && now.as_deref() == Some("true") { self.word("OptiFG", "HUDFix", &["auto"], None); }
    }

    /// Lines Core before 3.3.0 added for a release that never had them.
    fn leftovers(&mut self) {
        for key in self.reference.stray() { self.out.text = remove(&self.out.text, "FrameGen", key); }
    }
}

/// The game's ini with Core's choice in it.
pub fn apply(text: &str, reference: &Reference, choice: &Choice) -> Outcome {
    let mut ini = Writer { reference, out: Outcome { text: text.to_string(), missing: Vec::new() } };
    let upscaler = UPSCALERS.iter().find(|entry| entry.id == choice.upscaler).unwrap_or(&UPSCALERS[0]);
    ini.word("Upscalers", "Dx11Upscaler", upscaler.dx11, Some(UPSCALER));
    ini.word("Upscalers", "Dx12Upscaler", upscaler.dx12, Some(UPSCALER));
    ini.word("Upscalers", "VulkanUpscaler", upscaler.vulkan, Some(UPSCALER));
    // Auto already means FSR 4 on the cards Core offers it for, so a release without this key loses nothing.
    ini.word("FSR", "Fsr4Update", &[if choice.upscaler == "fsr4" { "true" } else { "auto" }], None);
    let ratio = RATIOS.iter().find(|(id, _)| *id == choice.quality).map_or("1.5", |(_, ratio)| *ratio);
    ini.word("QualityOverrides", "QualityRatioOverrideEnabled", &["true"], Some(QUALITY));
    for key in RATIO_KEYS { ini.number("QualityOverrides", key, ratio, QUALITY); }
    ini.frame_gen(&choice.framegen);
    ini.word("Sharpness", "OverrideSharpness", &["true"], Some(SHARPNESS));
    ini.number("Sharpness", "Sharpness", &format!("{:.2}", f64::from(choice.sharpness.min(100)) / 100.0), SHARPNESS);
    ini.out
}

/// Core before 3.3.0 wrote FGType also where only FGInput and FGOutput count (and Enabled in the wrong section for older
/// releases), so the frame generation chosen never ran. Moves that choice to the right keys and takes the stray lines out,
/// which also makes it happen once. Nothing else changes; frame generation set in OptiScaler's own menu since then stays.
/// With `frames_elsewhere` (Lossless Scaling makes them for this game) the stray lines only go: the two never stack.
/// None: nothing to correct.
pub fn correct(text: &str, reference: &Reference, frames_elsewhere: bool) -> Option<Outcome> {
    let lines = split(text);
    if !reference.stray().iter().any(|key| key_line(&lines, "FrameGen", key).is_some()) { return None; }
    let mut ini = Writer { reference, out: Outcome { text: text.to_string(), missing: Vec::new() } };
    if frames_elsewhere {
        // Only the stray lines go, below.
    } else if reference.enabled_section() == "OptiFG" {
        if let (Some(on), None) = (value(text, "FrameGen", "Enabled"), value(text, "OptiFG", "Enabled")) {
            ini.word("OptiFG", "Enabled", &[if on.eq_ignore_ascii_case("true") { "true" } else { "false" }], Some(FRAMES));
        }
    } else {
        let chosen = value(text, "FrameGen", "FGType").and_then(|old| FRAME_GEN.iter().find(|entry| entry.id != "off" && entry.before.eq_ignore_ascii_case(&old)));
        let untouched = value(text, "FrameGen", "FGInput").is_none() && value(text, "FrameGen", "FGOutput").is_none()
            && value(text, "FrameGen", "Enabled").is_some_and(|on| on.eq_ignore_ascii_case("true"));
        if let (Some(entry), true) = (chosen, untouched) { ini.frame_gen(entry.id); }
    }
    ini.leftovers();
    Some(ini.out)
}

/// The DLLs a frame generation choice needs that aren't among `present` (file names, any folder).
pub fn missing_files(framegen: &str, present: &[String]) -> Vec<&'static str> {
    FRAME_GEN.iter().find(|entry| entry.id == framegen).map(|entry| entry.files).unwrap_or_default().iter()
        .filter(|group| !group.iter().any(|name| present.iter().any(|have| have.eq_ignore_ascii_case(name))))
        .map(|group| group[0]).collect()
}

/// What to tell the player when a part of the choice wasn't taken; None when all of it was.
pub fn told(version: &str, missing: &[Missing]) -> Option<String> {
    let mut parts: Vec<&str> = missing.iter().filter_map(|entry| entry.what).collect();
    parts.dedup();
    let last = parts.pop()?;
    let list = if parts.is_empty() { last.to_string() } else { format!("{} and {last}", parts.join(", ")) };
    Some(format!("OptiScaler {version} doesn't take Core's setting for {list}. In the game, Insert opens OptiScaler's own menu."))
}

#[cfg(test)]
mod tests {
    use super::*;

    const V095: &str = include_str!("optiscaler_v0.9.5.ini");
    /// The same keys in v0.7.9's ini, the last before FGInput and FGOutput.
    const V079: &str = "[Upscalers]\n; fsr22 (native DX11), fsr31 (native DX11), xess (native DX11, Arc only), xess_12 (dx11on12), fsr31_12 (dx11on12, FSR4), dlss - Default (auto) is fsr22\nDx11Upscaler=auto\n\
        ; xess, fsr21, fsr22, fsr31 (also for FSR4), dlss - Default (auto) is xess\nDx12Upscaler=auto\n; fsr21, fsr22, fsr31, xess, dlss - Default (auto) is fsr21\nVulkanUpscaler=auto\n\
        [FrameGen]\n; optifg - requires amd_fidelityfx_dx12.dll\n; nofg, optifg, nukems - Default (auto) is nofg\nFGType=auto\n\
        [OptiFG]\n; true or false - Default (auto) is false\nEnabled=auto\n; true or false - Default (auto) is false\nHUDFix=auto\n\
        [FSR]\n; true or false - Default (auto) is depends on GPU\nFsr4Update=auto\n[Sharpness]\n; true or false - Default (auto) is false\nOverrideSharpness=auto\n; 0.0 to 1.0\nSharpness=auto\n\
        [QualityOverrides]\n; true or false - Default (auto) is false\nQualityRatioOverrideEnabled=auto\nQualityRatioDLAA=auto\nQualityRatioUltraQuality=auto\nQualityRatioQuality=auto\nQualityRatioBalanced=auto\nQualityRatioPerformance=auto\nQualityRatioUltraPerformance=auto\n";

    /// v0.9.5 with the names of OptiScaler's main branch on 25 Dec 2026: ffx for fsr31, and no Fsr4Update.
    fn next() -> String {
        V095.replace("fsr31 (native DX11), ", "").replace("fsr31_12 (dx11on12, FSR4)", "ffx_12 (FSR 2.3; 3.1; 4.x)").replace("fsr31 (also for FSR4)", "ffx (FSR 2.3; 3.1; 4.x)")
            .replace("fsr31 (native VK)", "ffx (native FSR 2.3; 3.1)").replace("fsr31_12 (VKon12, FSR4)", "ffx_12 (FSR 2.3; 3.1; 4.x)").replace("Fsr4Update=auto", "Fsr4GpuSupport=auto")
    }

    fn choice(upscaler: &str, quality: &str, framegen: &str, sharpness: u8) -> Choice {
        Choice { upscaler: upscaler.into(), quality: quality.into(), framegen: framegen.into(), sharpness }
    }

    fn every() -> Vec<Choice> {
        let mut all = Vec::new();
        for upscaler in UPSCALERS { for (quality, _) in RATIOS { for frames in FRAME_GEN { for sharpness in [0, 40, 100] {
            all.push(choice(upscaler.id, quality, frames.id, sharpness));
        } } } }
        all
    }

    fn at(out: &Outcome, section: &str, key: &str) -> String { value(&out.text, section, key).unwrap_or("auto".into()) }

    /// Every line Core changes is a key of the shipped ini, with a value its comment lists.
    #[test]
    fn everything_core_writes_is_in_the_shipped_ini() {
        let reference = Reference::read(V095);
        for wanted in every() {
            let out = apply(V095, &reference, &wanted);
            assert_eq!(out.missing, [], "{}/{}/{}", wanted.upscaler, wanted.quality, wanted.framegen);
            assert_eq!(out.text.lines().count(), V095.lines().count(), "a key v0.9.5 doesn't have was added");
            let mut section = "";
            for (before, after) in V095.lines().zip(out.text.lines()) {
                if before.starts_with('[') { section = before.trim_matches(['[', ']']); }
                if before == after { continue; }
                let ((key, _), (same, value)) = (before.split_once('=').unwrap(), after.split_once('=').unwrap());
                assert_eq!(key, same);
                match value.parse::<f64>() {
                    Ok(number) if key == "Sharpness" => {
                        assert!(reference.comment(section, key).unwrap().contains("between 0.0 and 1.0") && (0.0..=1.0).contains(&number));
                    }
                    Ok(number) => assert!(key.starts_with("QualityRatio") && (1.0..=3.0).contains(&number)),
                    Err(_) => assert!(reference.comment(section, key).unwrap().contains(value) && reference.listed(section, key, &[value]).is_some(), "{key}={value}"),
                }
            }
        }
    }

    #[test]
    fn frame_generation_goes_to_input_and_output() {
        let reference = Reference::read(V095);
        let read = |out: &Outcome| ["Enabled", "FGInput", "FGOutput"].map(|key| at(out, "FrameGen", key));
        let fsr = apply(V095, &reference, &choice("fsr4", "quality", "fsr", 40));
        assert_eq!((read(&fsr), at(&fsr, "OptiFG", "HUDFix")), (["true", "upscaler", "fsrfg"].map(String::from), "true".into()));
        let xess = apply(&fsr.text, &reference, &choice("fsr4", "quality", "xess", 40));
        assert_eq!((read(&xess), at(&xess, "OptiFG", "HUDFix")), (["true", "upscaler", "xefg"].map(String::from), "auto".into()));
        let off = apply(&fsr.text, &reference, &choice("fsr4", "quality", "off", 40));
        assert_eq!((read(&off), at(&off, "OptiFG", "HUDFix")), (["false", "nofg", "nofg"].map(String::from), "auto".into()));
        assert!(!fsr.text.contains("FGType"));
        // HUDFix switched off in OptiScaler's own menu stays off (it saves names its own way: "FSRFG").
        let own = set(&set(&fsr.text, "OptiFG", "HUDFix", "false"), "FrameGen", "FGOutput", "FSRFG");
        assert_eq!(at(&apply(&own, &reference, &choice("fsr4", "balanced", "fsr", 40)), "OptiFG", "HUDFix"), "false");
    }

    #[test]
    fn an_older_release_keeps_its_own_names() {
        let reference = Reference::read(V079);
        let out = apply(V079, &reference, &choice("fsr4", "quality", "fsr", 40));
        assert_eq!(out.missing, []);
        assert_eq!((at(&out, "FrameGen", "FGType"), at(&out, "OptiFG", "Enabled"), at(&out, "Upscalers", "VulkanUpscaler")), ("optifg".into(), "true".into(), "fsr31".into()));
        assert!(!out.text.contains("FGInput") && !out.text.contains("FGOutput") && key_line(&split(&out.text), "FrameGen", "Enabled").is_none());
        // It has no XeSS frame generation: none is on, and Core says so.
        let xess = apply(&out.text, &reference, &choice("xess", "quality", "xess", 40));
        assert_eq!((at(&xess, "FrameGen", "FGType"), at(&xess, "OptiFG", "Enabled")), ("nofg".into(), "false".into()));
        assert_eq!(xess.missing, [Missing { key: "FrameGen.FGType=xefg".into(), what: Some(FRAMES) }]);
        assert!(told("v0.7.9", &xess.missing).unwrap().starts_with("OptiScaler v0.7.9 doesn't take Core's setting for frame generation."));
    }

    #[test]
    fn the_next_release_gets_its_new_names() {
        let ini = next();
        let reference = Reference::read(&ini);
        let out = apply(&ini, &reference, &choice("fsr4", "quality", "off", 40));
        assert_eq!(["Dx11Upscaler", "Dx12Upscaler", "VulkanUpscaler"].map(|key| at(&out, "Upscalers", key)), ["ffx_12", "ffx", "ffx_12"]);
        assert_eq!(at(&apply(&ini, &reference, &choice("fsr31", "quality", "off", 40)), "Upscalers", "VulkanUpscaler"), "ffx");
        // Fsr4Update is gone: logged, but FSR 4 is that release's own default on these cards, so no word to the player.
        assert_eq!(out.missing, [Missing { key: "FSR.Fsr4Update=true".into(), what: None }]);
        assert_eq!(told("v0.10.0", &out.missing), None);
    }

    #[test]
    fn a_name_the_release_dropped_is_left_alone_and_told() {
        let ini = V095.replace("fsr31", "fsr5").replace("Sharpness=auto", "Sharpen=auto");
        let out = apply(&ini, &Reference::read(&ini), &choice("fsr4", "quality", "off", 40));
        assert_eq!(at(&out, "Upscalers", "Dx12Upscaler"), "auto");
        assert!(!out.text.contains("\nSharpness="));
        assert_eq!(out.missing.iter().filter(|entry| entry.what == Some(UPSCALER)).count(), 3);
        assert_eq!(told("v1.0", &out.missing).unwrap(), "OptiScaler v1.0 doesn't take Core's setting for the upscaler and the sharpness. In the game, Insert opens OptiScaler's own menu.");
    }

    /// What Core 3.2.0 left in a v0.9.5 ini.
    fn before(kind: &str) -> String {
        let on = if kind == "nofg" { "false" } else { "true" };
        set(&set(&set(V095, "Upscalers", "Dx12Upscaler", "xess"), "FrameGen", "Enabled", on), "FrameGen", "FGType", kind)
    }

    #[test]
    fn a_set_up_game_is_corrected_once() {
        let reference = Reference::read(V095);
        let fixed = correct(&before("optifg"), &reference, false).unwrap();
        assert_eq!(["Enabled", "FGInput", "FGOutput"].map(|key| at(&fixed, "FrameGen", key)), ["true", "upscaler", "fsrfg"]);
        // Frame generation's own keys differ from what was there, less the stray line, and nothing else.
        let was: Vec<String> = split(&before("optifg")).into_iter().filter(|line| !line.starts_with("FGType")).collect();
        assert_eq!(was.iter().zip(fixed.text.lines()).filter(|(old, new)| old != new).count(), 3); // FGInput, FGOutput, HUDFix
        assert_eq!(at(&fixed, "Upscalers", "Dx12Upscaler"), "xess");
        assert_eq!(correct(&fixed.text, &reference, false), None);
        assert_eq!(at(&correct(&before("xefg"), &reference, false).unwrap(), "FrameGen", "FGOutput"), "xefg");
        let off = correct(&before("nofg"), &reference, false).unwrap();
        assert!(!off.text.contains("FGType") && at(&off, "FrameGen", "FGInput") == "auto");
        assert_eq!(correct(V095, &reference, false), None);
        let lossless = correct(&before("optifg"), &reference, true).unwrap();
        assert!(!lossless.text.contains("FGType") && at(&lossless, "FrameGen", "FGInput") == "auto");
        // Without the release's own ini to go by, the game's says as much.
        assert_eq!(correct(&before("optifg"), &Reference::read(&before("optifg")), false), Some(fixed));
    }

    #[test]
    fn frame_generation_set_in_the_menu_since_stays() {
        let reference = Reference::read(V095);
        let own = set(&set(&before("optifg"), "FrameGen", "FGInput", "DLSSG"), "FrameGen", "FGOutput", "XeFG");
        let fixed = correct(&own, &reference, false).unwrap();
        assert_eq!((at(&fixed, "FrameGen", "FGInput"), at(&fixed, "FrameGen", "FGOutput"), at(&fixed, "OptiFG", "HUDFix")), ("DLSSG".into(), "XeFG".into(), "auto".into()));
        let switched_off = correct(&set(&before("optifg"), "FrameGen", "Enabled", "false"), &reference, false).unwrap();
        assert_eq!((at(&switched_off, "FrameGen", "Enabled"), at(&switched_off, "FrameGen", "FGInput")), ("false".into(), "auto".into()));
    }

    #[test]
    fn an_older_release_is_corrected_too() {
        let reference = Reference::read(V079);
        let fixed = correct(&set(&set(V079, "FrameGen", "Enabled", "true"), "FrameGen", "FGType", "optifg"), &reference, false).unwrap();
        assert_eq!((at(&fixed, "OptiFG", "Enabled"), at(&fixed, "FrameGen", "FGType"), at(&fixed, "FrameGen", "Enabled")), ("true".into(), "optifg".into(), "auto".into()));
        assert_eq!(correct(&fixed.text, &reference, false), None);
        let was = set(&set(V079, "FrameGen", "Enabled", "true"), "FrameGen", "FGType", "optifg");
        assert_eq!(correct(&was, &Reference::read(&was), false), Some(fixed));
    }

    #[test]
    fn the_files_frame_generation_needs() {
        let have = |names: &[&str]| names.iter().map(|name| name.to_string()).collect::<Vec<_>>();
        assert!(missing_files("off", &[]).is_empty());
        assert_eq!(missing_files("fsr", &have(&["amd_fidelityfx_dx12.dll"])), ["amd_fidelityfx_framegeneration_dx12.dll"]);
        assert!(missing_files("fsr", &have(&["amd_fidelityfx_loader_dx12.dll", "AMD_FidelityFX_framegeneration_dx12.dll"])).is_empty());
        assert_eq!(missing_files("xess", &have(&["libxess.dll", "libxess_fg.dll"])), ["libxell.dll"]);
    }

    #[test]
    fn ini_keys_change_in_place() {
        let text = "[Upscalers]\r\nDx12Upscaler = auto\r\n; Dx11Upscaler=fsr22\r\n[Sharpness]\r\nSharpness=auto\r\n";
        let out = set(text, "Upscalers", "Dx12Upscaler", "fsr31");
        assert!(out.contains("Dx12Upscaler=fsr31") && !out.contains("Dx12Upscaler = auto"));
        let out = set(&out, "Upscalers", "Dx11Upscaler", "xess");
        assert!(out.contains("; Dx11Upscaler=fsr22") && out.contains("Dx11Upscaler=xess\r\n[Sharpness]"));
        assert!(set(&out, "FrameGen", "FGInput", "nofg").ends_with("[FrameGen]\r\nFGInput=nofg\r\n"));
    }
}
