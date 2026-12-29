//! Where mods come from (spec, "Sources and sign-in"): Nexus Mods (the player's own key from Windows' Credential
//! Manager for downloads and updates; browsing needs none), GameBanana and Thunderstore (public), and GitHub
//! releases for frameworks. Browse shows them together, sorted by popularity.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .connect_timeout(Duration::from_secs(15)).timeout(Duration::from_secs(60))
    .user_agent("Core-Forge/2.0 (Eternal)").build().unwrap_or_default());

pub fn client() -> &'static reqwest::Client { &CLIENT }

const NEXUS_API: &str = "https://api.nexusmods.com";
const NO_ANSWER: &str = "That source didn't answer. Try again in a moment.";

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Listing {
    /// nexus | thunderstore | gamebanana
    pub source: String,
    /// The source's own id (Nexus mod id, Thunderstore "Owner-Name", GameBanana mod id).
    pub id: String,
    pub name: String,
    pub author: String,
    pub summary: String,
    pub version: String,
    pub downloads: u64,
    pub likes: u64,
    pub image: Option<String>,
    pub category: Option<String>,
    pub page: Option<String>,
    pub updated: Option<String>,
    pub domain: Option<String>,
    pub size: Option<u64>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct BrowseAnswer {
    pub items: Vec<Listing>,
    /// Each source asked, and why one has nothing (not for this game, didn't answer).
    pub sources: Vec<SourceNote>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SourceNote { pub id: String, pub name: String, pub ok: bool, pub note: Option<String> }

fn text(value: &Value, keys: &[&str]) -> String {
    keys.iter().find_map(|key| value.pointer(key).and_then(|v| v.as_str().map(str::to_owned).or_else(|| v.as_u64().map(|n| n.to_string())))).unwrap_or_default()
}
fn number(value: &Value, keys: &[&str]) -> u64 {
    keys.iter().find_map(|key| value.pointer(key).and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.parse().ok())))).unwrap_or(0)
}

// ——— Nexus Mods ———

/// Nexus domain → its numeric game id (GraphQL), or None when Nexus has no such game.
static NEXUS_GAMES: LazyLock<Mutex<HashMap<String, Option<u64>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

async fn graphql(query: &str, variables: Value) -> Result<Value, String> {
    let response = client().post(format!("{NEXUS_API}/v2/graphql")).json(&json!({ "query": query, "variables": variables }))
        .send().await.map_err(|_| NO_ANSWER)?;
    if !response.status().is_success() { return Err(NO_ANSWER.into()); }
    let body: Value = response.json().await.map_err(|_| NO_ANSWER)?;
    if body.get("errors").and_then(Value::as_array).is_some_and(|errors| !errors.is_empty()) && body.get("data").is_none_or(Value::is_null) {
        return Err("Nexus Mods didn't take that question".into());
    }
    Ok(body.get("data").cloned().unwrap_or(Value::Null))
}

/// The domain Nexus knows this game by: the curated one, else a guess from the name checked against Nexus.
pub async fn nexus_domain(appid: Option<u32>, name: &str, known: Option<&str>) -> Option<String> {
    let candidate = known.map(str::to_owned).or_else(|| super::rules::curated(appid).map(|game| game.domain.to_owned()))
        .unwrap_or_else(|| super::rules::domain_guess(name));
    if candidate.is_empty() || !candidate.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-') { return None; }
    if let Some(cached) = NEXUS_GAMES.lock().ok().and_then(|map| map.get(&candidate).cloned()) { return cached.map(|_| candidate); }
    let answer = graphql("query($d:String!){ game(domainName:$d){ id name } }", json!({ "d": candidate })).await.ok();
    let id = answer.as_ref().and_then(|data| data.pointer("/game/id")).and_then(|id| id.as_u64().or_else(|| id.as_str().and_then(|s| s.parse().ok())));
    if answer.is_some() { if let Ok(mut map) = NEXUS_GAMES.lock() { map.insert(candidate.clone(), id); } }
    id.map(|_| candidate)
}

async fn nexus_browse(domain: &str, query: &str, page: u32) -> Result<Vec<Listing>, String> {
    let search = !query.trim().is_empty();
    let build = |with_category: bool| {
        let mut filters = vec!["gameDomainName: [{ value: $domain, op: EQUALS }]", "adultContent: [{ value: false }]"];
        if search { filters.push("name: [{ value: $search, op: WILDCARD }]"); }
        format!("query BrowseMods($domain: String!, $count: Int!, $offset: Int!{search_param}) {{ mods(filter: {{ {filters} }}, sort: [{{ downloads: {{ direction: DESC }} }}], count: $count, offset: $offset) {{ nodes {{ modId name summary author version endorsements downloads thumbnailUrl updatedAt{category} }} }} }}",
            search_param = if search { ", $search: String!" } else { "" }, filters = filters.join(" "),
            category = if with_category { " modCategory { name }" } else { "" })
    };
    let mut variables = json!({ "domain": domain, "count": 24, "offset": page.saturating_sub(1) * 24 });
    if search { variables["search"] = json!(query.trim()); }
    let data = match graphql(&build(true), variables.clone()).await { Ok(data) if !data.is_null() => data, _ => graphql(&build(false), variables).await? };
    let nodes = data.pointer("/mods/nodes").and_then(Value::as_array).cloned().unwrap_or_default();
    Ok(nodes.iter().map(|node| Listing {
        source: "nexus".into(), id: text(node, &["/modId"]), name: text(node, &["/name"]), author: text(node, &["/author"]),
        summary: text(node, &["/summary"]), version: text(node, &["/version"]), downloads: number(node, &["/downloads"]),
        likes: number(node, &["/endorsements"]), image: Some(text(node, &["/thumbnailUrl"])).filter(|s| !s.is_empty()),
        category: Some(text(node, &["/modCategory/name"])).filter(|s| !s.is_empty()),
        page: Some(format!("https://www.nexusmods.com/{domain}/mods/{}", text(node, &["/modId"]))),
        updated: Some(text(node, &["/updatedAt"])).filter(|s| !s.is_empty()), domain: Some(domain.to_owned()), size: None,
    }).filter(|listing| !listing.id.is_empty()).collect())
}

/// The player's Nexus key, from Windows' Credential Manager (typed on their phone; never shown or logged).
pub fn nexus_key() -> Option<String> { crate::eternal::vault::get("nexus-key") }

/// Asks Nexus about the account the key belongs to: (premium, name).
pub async fn nexus_validate() -> Result<(bool, String), String> {
    let key = nexus_key().ok_or("No Nexus Mods key yet")?;
    let response = client().get(format!("{NEXUS_API}/v1/users/validate.json")).header("apikey", key).send().await.map_err(|_| NO_ANSWER)?;
    if response.status().as_u16() == 401 { return Err("Nexus Mods didn't accept that key".into()); }
    if !response.status().is_success() { return Err(NO_ANSWER.into()); }
    let body: Value = response.json().await.map_err(|_| NO_ANSWER)?;
    Ok((body.get("is_premium").and_then(Value::as_bool).unwrap_or(false), text(&body, &["/name"])))
}

async fn nexus_get(path: &str) -> Result<Value, String> {
    let key = nexus_key().ok_or("Add your Nexus Mods key first (Forge shows a code to scan)")?;
    let response = client().get(format!("{NEXUS_API}{path}")).header("apikey", key).send().await.map_err(|_| NO_ANSWER)?;
    match response.status().as_u16() {
        200 => response.json().await.map_err(|_| NO_ANSWER.to_owned()),
        401 => Err("Nexus Mods didn't accept your key".into()),
        403 => {
            let body = response.text().await.unwrap_or_default();
            if body.to_lowercase().contains("premium") { Err("premium".into()) } else { Err("Nexus Mods won't give that file out just now (it may have been taken down)".into()) }
        }
        404 => Err("Nexus Mods doesn't have that any more".into()),
        429 => Err("Nexus Mods asked Forge to slow down; try again in a while".into()),
        _ => Err(NO_ANSWER.into()),
    }
}

/// A mod's main file: (file id, file name, version, size).
pub async fn nexus_main_file(domain: &str, mod_id: u64, avoid: &str) -> Result<(u64, String, String, u64), String> {
    let body = nexus_get(&format!("/v1/games/{domain}/mods/{mod_id}/files.json?category=main")).await?;
    let mut files = body.get("files").and_then(Value::as_array).cloned().unwrap_or_default();
    if files.is_empty() {
        let all = nexus_get(&format!("/v1/games/{domain}/mods/{mod_id}/files.json")).await?;
        files = all.get("files").and_then(Value::as_array).cloned().unwrap_or_default();
    }
    let avoid = avoid.trim_start_matches('!').to_lowercase();
    files.retain(|file| avoid.is_empty() || !text(file, &["/file_name"]).to_lowercase().contains(&avoid));
    let best = files.iter().find(|file| file.get("is_primary").and_then(Value::as_bool) == Some(true))
        .or_else(|| files.iter().max_by_key(|file| number(file, &["/uploaded_timestamp"])))
        .ok_or("That mod has no file to download")?;
    Ok((number(best, &["/file_id"]), text(best, &["/file_name"]), text(best, &["/version", "/mod_version"]), number(best, &["/size_in_bytes"])))
}

/// A download address for a Nexus file: direct for Premium, or with the key and expiry from an nxm link.
pub async fn nexus_link(domain: &str, mod_id: u64, file_id: u64, nxm: Option<(&str, &str)>) -> Result<String, String> {
    let mut path = format!("/v1/games/{domain}/mods/{mod_id}/files/{file_id}/download_link.json");
    if let Some((key, expires)) = nxm {
        if !key.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_') || !expires.chars().all(|ch| ch.is_ascii_digit()) { return Err("That Nexus link doesn't look right".into()); }
        path.push_str(&format!("?key={key}&expires={expires}"));
    }
    let body = nexus_get(&path).await?;
    body.as_array().and_then(|links| links.first()).map(|link| text(link, &["/URI"])).filter(|uri| uri.starts_with("https://"))
        .ok_or_else(|| NO_ANSWER.to_owned())
}

/// Requirements Nexus lists for a mod (other mods), shown as Install buttons before the mod itself.
pub async fn nexus_requirements(domain: &str, mod_id: u64) -> Vec<(u64, String)> {
    let Some(game_id) = NEXUS_GAMES.lock().ok().and_then(|map| map.get(domain).cloned().flatten()) else { return Vec::new() };
    let query = format!("{{ legacyMods(ids: [{{gameId: {game_id}, modId: {mod_id}}}]) {{ nodes {{ modRequirements {{ nexusRequirements {{ nodes {{ modName modId }} }} }} }} }} }}");
    let Ok(data) = graphql(&query, json!({})).await else { return Vec::new() };
    data.pointer("/legacyMods/nodes/0/modRequirements/nexusRequirements/nodes").and_then(Value::as_array).cloned().unwrap_or_default()
        .iter().filter_map(|node| Some((number(node, &["/modId"]), text(node, &["/modName"]))).filter(|(id, _)| *id > 0)).collect()
}

/// Latest versions of Nexus mods (public GraphQL; no key needed): mod id → version.
pub async fn nexus_versions(domain: &str, mod_ids: &[u64]) -> HashMap<u64, String> {
    let mut out = HashMap::new();
    let Some(game_id) = NEXUS_GAMES.lock().ok().and_then(|map| map.get(domain).cloned().flatten()) else { return out };
    for chunk in mod_ids.chunks(20) {
        let ids: Vec<String> = chunk.iter().map(|id| format!("{{gameId: {game_id}, modId: {id}}}")).collect();
        let query = format!("{{ legacyMods(ids: [{}]) {{ nodes {{ modId version }} }} }}", ids.join(", "));
        if let Ok(data) = graphql(&query, json!({})).await {
            for node in data.pointer("/legacyMods/nodes").and_then(Value::as_array).cloned().unwrap_or_default() {
                out.insert(number(&node, &["/modId"]), text(&node, &["/version"]));
            }
        }
    }
    out
}

// ——— Thunderstore ———

async fn thunderstore_browse(community: &str, query: &str, page: u32) -> Result<Vec<Listing>, String> {
    let mut url = reqwest::Url::parse(&format!("https://thunderstore.io/api/cyberstorm/listing/{community}/")).map_err(|e| e.to_string())?;
    url.query_pairs_mut().append_pair("ordering", "most-downloaded").append_pair("page", &page.max(1).to_string()).append_pair("q", query.trim());
    let response = client().get(url).send().await.map_err(|_| NO_ANSWER)?;
    if !response.status().is_success() { return Err(NO_ANSWER.into()); }
    let body: Value = response.json().await.map_err(|_| NO_ANSWER)?;
    let results = body.get("results").and_then(Value::as_array).cloned().unwrap_or_default();
    Ok(results.iter().filter(|item| item.get("is_nsfw").and_then(Value::as_bool) != Some(true) && item.get("is_deprecated").and_then(Value::as_bool) != Some(true))
        .map(|item| {
            let owner = text(item, &["/namespace", "/owner"]);
            let name = text(item, &["/name"]);
            Listing {
                source: "thunderstore".into(), id: format!("{owner}-{name}"), name: name.replace('_', " "), author: owner.clone(),
                summary: text(item, &["/description"]), version: text(item, &["/latest_version_number", "/version_number"]),
                downloads: number(item, &["/download_count", "/downloads"]), likes: number(item, &["/rating_count", "/rating_score"]),
                image: Some(text(item, &["/icon_url"])).filter(|s| !s.is_empty()),
                category: item.get("categories").and_then(Value::as_array).and_then(|list| list.first()).map(|cat| text(cat, &["/name"])).filter(|s| !s.is_empty()),
                page: Some(format!("https://thunderstore.io/c/{community}/p/{owner}/{name}/")), updated: Some(text(item, &["/last_updated"])).filter(|s| !s.is_empty()),
                domain: Some(community.to_owned()), size: None,
            }
        }).filter(|listing| !listing.author.is_empty()).collect())
}

/// A Thunderstore package's latest version: (version, download address, dependencies as "Owner-Name").
pub async fn thunderstore_package(package: &str) -> Result<(String, String, Vec<String>), String> {
    let (owner, name) = package.split_once('-').ok_or("That package name doesn't look right")?;
    if !package.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_') { return Err("That package name doesn't look right".into()); }
    let response = client().get(format!("https://thunderstore.io/api/experimental/package/{owner}/{name}/")).send().await.map_err(|_| NO_ANSWER)?;
    if !response.status().is_success() { return Err(NO_ANSWER.into()); }
    let body: Value = response.json().await.map_err(|_| NO_ANSWER)?;
    let latest = body.get("latest").cloned().unwrap_or(Value::Null);
    let url = text(&latest, &["/download_url"]);
    if !url.starts_with("https://") { return Err(NO_ANSWER.into()); }
    let deps = latest.get("dependencies").and_then(Value::as_array).cloned().unwrap_or_default().iter()
        .filter_map(|dep| dep.as_str()).map(|dep| { let parts: Vec<&str> = dep.rsplitn(2, '-').collect(); parts.last().copied().unwrap_or(dep).to_owned() })
        // Core 3.4.0 (code check 43): the BepInEx pack stays in the list; jobs.rs leaves it out only where BepInEx is
        // already in the game or Forge installs it itself.
        .collect();
    Ok((text(&latest, &["/version_number"]), url, deps))
}

// ——— GameBanana ———

static BANANA_GAMES: LazyLock<Mutex<HashMap<String, Option<u64>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

async fn gamebanana_game(name: &str) -> Option<u64> {
    let key = name.to_lowercase();
    if let Some(cached) = BANANA_GAMES.lock().ok().and_then(|map| map.get(&key).cloned()) { return cached; }
    let mut url = reqwest::Url::parse("https://gamebanana.com/apiv11/Util/Search/Results").ok()?;
    url.query_pairs_mut().append_pair("_sModelName", "Game").append_pair("_sSearchString", name);
    let body: Value = client().get(url).send().await.ok()?.json().await.ok()?;
    let simple = |text: &str| text.to_lowercase().chars().filter(|ch| ch.is_alphanumeric()).collect::<String>();
    let id = body.get("_aRecords").and_then(Value::as_array).and_then(|records| records.iter()
        .find(|record| simple(&text(record, &["/_sName"])) == simple(name))).map(|record| number(record, &["/_idRow"])).filter(|id| *id > 0);
    if let Ok(mut map) = BANANA_GAMES.lock() { map.insert(key, id); }
    id
}

async fn gamebanana_browse(name: &str, query: &str, page: u32) -> Result<Vec<Listing>, String> {
    let game = gamebanana_game(name).await.ok_or("not-here")?;
    let mut url = reqwest::Url::parse("https://gamebanana.com/apiv11/Mod/Index").map_err(|e| e.to_string())?;
    url.query_pairs_mut().append_pair("_nPerpage", "24").append_pair("_nPage", &page.max(1).to_string())
        .append_pair("_aFilters[Generic_Game]", &game.to_string()).append_pair("_sSort", "Generic_MostDownloaded");
    if !query.trim().is_empty() { url.query_pairs_mut().append_pair("_aFilters[Generic_Name]", query.trim()); }
    let response = client().get(url).send().await.map_err(|_| NO_ANSWER)?;
    if !response.status().is_success() { return Err(NO_ANSWER.into()); }
    let body: Value = response.json().await.map_err(|_| NO_ANSWER)?;
    let records = body.get("_aRecords").and_then(Value::as_array).cloned().unwrap_or_default();
    Ok(records.iter().map(|record| {
        let image = record.pointer("/_aPreviewMedia/_aImages/0").map(|img| format!("{}/{}", text(img, &["/_sBaseUrl"]), text(img, &["/_sFile220", "/_sFile"])))
            .filter(|url| url.starts_with("https://"));
        Listing {
            source: "gamebanana".into(), id: text(record, &["/_idRow"]), name: text(record, &["/_sName"]), author: text(record, &["/_aSubmitter/_sName"]),
            summary: String::new(), version: text(record, &["/_sVersion"]), downloads: number(record, &["/_nDownloadCount", "/_nViewCount"]),
            likes: number(record, &["/_nLikeCount"]), image, category: Some(text(record, &["/_aRootCategory/_sName"])).filter(|s| !s.is_empty()),
            page: Some(text(record, &["/_sProfileUrl"])).filter(|s| s.starts_with("https://")), updated: Some(text(record, &["/_tsDateUpdated", "/_tsDateModified"])).filter(|s| !s.is_empty()),
            domain: None, size: None,
        }
    }).filter(|listing| !listing.id.is_empty()).collect())
}

/// A GameBanana mod's newest file: (download address, file name, md5).
pub async fn gamebanana_file(mod_id: &str) -> Result<(String, String, Option<String>), String> {
    if !mod_id.chars().all(|ch| ch.is_ascii_digit()) { return Err("That GameBanana mod id doesn't look right".into()); }
    let body: Value = client().get(format!("https://gamebanana.com/apiv11/Mod/{mod_id}/DownloadPage")).send().await.map_err(|_| NO_ANSWER)?
        .json().await.map_err(|_| NO_ANSWER)?;
    let files = body.get("_aFiles").and_then(Value::as_array).cloned().unwrap_or_default();
    let best = files.iter().max_by_key(|file| number(file, &["/_tsDateAdded", "/_idRow"])).ok_or("That mod has no file to download")?;
    let url = text(best, &["/_sDownloadUrl"]);
    if !url.starts_with("https://") { return Err(NO_ANSWER.into()); }
    Ok((url, text(best, &["/_sFile"]), Some(text(best, &["/_sMd5Checksum"])).filter(|s| !s.is_empty())))
}

pub async fn gamebanana_version(mod_id: &str) -> Option<String> {
    let body: Value = client().get(format!("https://gamebanana.com/apiv11/Mod/{mod_id}?_csvProperties=_sVersion,_tsDateModified")).send().await.ok()?.json().await.ok()?;
    let version = text(&body, &["/_sVersion"]);
    Some(if version.is_empty() { text(&body, &["/_tsDateModified"]) } else { version })
}

// ——— GitHub (frameworks) ———

/// The newest release's asset for a framework: (download address, asset name, version tag).
pub async fn github_asset(repo: &str, pick: &str) -> Result<(String, String, String), String> {
    let response = client().get(format!("https://api.github.com/repos/{repo}/releases/latest")).header("Accept", "application/vnd.github+json")
        .send().await.map_err(|_| NO_ANSWER)?;
    if !response.status().is_success() { return Err(NO_ANSWER.into()); }
    let body: Value = response.json().await.map_err(|_| NO_ANSWER)?;
    let assets = body.get("assets").and_then(Value::as_array).cloned().unwrap_or_default();
    let pick = pick.to_lowercase();
    let usable = |name: &str| { let lower = name.to_lowercase(); [".zip", ".7z"].iter().any(|ext| lower.ends_with(ext)) && !lower.contains("source") && !lower.contains("pdb") && !lower.contains("debug") };
    let asset = assets.iter().filter(|asset| usable(&text(asset, &["/name"])))
        .find(|asset| pick.is_empty() || text(asset, &["/name"]).to_lowercase().contains(&pick))
        .or_else(|| assets.iter().find(|asset| usable(&text(asset, &["/name"])))).ok_or("That release has no file Forge can use")?;
    Ok((text(asset, &["/browser_download_url"]), text(asset, &["/name"]), text(&body, &["/tag_name"])))
}

// ——— Browse ———

pub struct GameInfo<'a> { pub appid: Option<u32>, pub name: &'a str, pub domain: Option<&'a str>, pub rom: bool }

/// Mods for this game from every source (or one), most downloaded first.
pub async fn browse(game: &GameInfo<'_>, query: &str, only: Option<&str>, page: u32) -> BrowseAnswer {
    let mut answer = BrowseAnswer::default();
    let wants = |id: &str| only.is_none_or(|only| only == id || only.is_empty() || only == "all");
    if wants("nexus") && !game.rom {
        match nexus_domain(game.appid, game.name, game.domain).await {
            Some(domain) => match nexus_browse(&domain, query, page).await {
                Ok(items) => { answer.items.extend(items); answer.sources.push(SourceNote { id: "nexus".into(), name: "Nexus Mods".into(), ok: true, note: None }); }
                Err(error) => answer.sources.push(SourceNote { id: "nexus".into(), name: "Nexus Mods".into(), ok: false, note: Some(error) }),
            },
            None => answer.sources.push(SourceNote { id: "nexus".into(), name: "Nexus Mods".into(), ok: false, note: Some("Not on Nexus Mods".into()) }),
        }
    }
    if wants("thunderstore") {
        if let Some(community) = super::rules::thunderstore(game.appid) {
            match thunderstore_browse(community, query, page).await {
                Ok(items) => { answer.items.extend(items); answer.sources.push(SourceNote { id: "thunderstore".into(), name: "Thunderstore".into(), ok: true, note: None }); }
                Err(error) => answer.sources.push(SourceNote { id: "thunderstore".into(), name: "Thunderstore".into(), ok: false, note: Some(error) }),
            }
        }
    }
    if wants("gamebanana") {
        match gamebanana_browse(game.name, query, page).await {
            Ok(items) => { answer.items.extend(items); answer.sources.push(SourceNote { id: "gamebanana".into(), name: "GameBanana".into(), ok: true, note: None }); }
            Err(error) => answer.sources.push(SourceNote { id: "gamebanana".into(), name: "GameBanana".into(), ok: false,
                note: Some(if error == "not-here" { "Not on GameBanana".into() } else { error }) }),
        }
    }
    answer.items.sort_by(|a, b| b.downloads.cmp(&a.downloads));
    answer
}
