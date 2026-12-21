//! Core 2.0.0: controlling Home Assistant entities from Core itself.
//!
//! The bridge in `home_assistant.rs` shares Core's own six entities out and answers `core_command`
//! (sleep, launch). This module is the other direction: the player picks a few entities in Settings ›
//! Home Assistant, and the Control Center widget (eternal/controlCenter/entities.tsx) turns them on and
//! off through `ha_service`, which POSTs to Home Assistant's `api/services/<domain>/<service>`.
//!
//! Deliberately wider than `home_assistant::publish`: `publish` only writes Core's fixed ENTITIES list,
//! because Core is speaking about itself. Here the player chooses which of *their own* entities to put
//! on a button, so any `domain.service` the validation below accepts may be called. What is still
//! refused: anything that isn't a plain HA domain/service name (ASCII alnum + underscore, <= 40 chars),
//! anything that isn't a valid `domain.object_id` entity id, and service data other than a flat object
//! of short scalars (<= 8 keys, <= 500 chars for a string). No path traversal, no free-form JSON.
//!
//! The address is the one in Settings (`haUrl`), the token the one in Core's vault (`ha-token`), the same
//! pair `home_assistant.rs` uses; nothing new is stored. Like the rest of the bridge, nothing here runs
//! until both are set.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Longest domain, service or entity id accepted.
const MAX_NAME: usize = 40;
/// Longest `entity_id` string (domain.object_id).
const MAX_ENTITY: usize = 80;
/// Most service-data keys accepted.
const MAX_DATA_KEYS: usize = 8;

/// One HA domain: `light`, `switch`, `script`, `scene`, `media_player`, ... (letters, digits, underscore).
fn valid_name(text: &str) -> bool {
    !text.is_empty() && text.len() <= MAX_NAME && text.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// One `entity_id`: `domain.object_id`, object id with letters, digits and underscores (HA also allows
/// dots inside an object id, e.g. `light.lamp.kitchen`; a leading digit is fine).
fn valid_entity(text: &str) -> bool {
    if text.is_empty() || text.len() > MAX_ENTITY || text.chars().any(char::is_control) { return false; }
    let Some((domain, object)) = text.split_once('.') else { return false; };
    valid_name(domain) && !object.is_empty() && object.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.')
}

/// Service data: a flat object of scalars, each value short. Anything nested is dropped rather than
/// refused: a toggle doesn't need it, and JSON-in-a-string for HA's `service_data` is not the launcher's
/// business (a scene or a script can be called with no data at all).
fn clean_data(data: Option<Value>) -> serde_json::Map<String, Value> {
    let mut out = serde_json::Map::new();
    if let Some(Value::Object(map)) = data {
        for (key, value) in map.into_iter().take(MAX_DATA_KEYS) {
            if key.is_empty() || key.len() > 40 || !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') { continue; }
            let short = match value {
                Value::String(text) => Some(text).filter(|text| text.len() <= 500)
                    .map(|text| text.chars().filter(|c| !c.is_control()).collect::<String>())
                    .map(Value::String),
                Value::Number(number) => Some(Value::Number(number)),
                Value::Bool(flag) => Some(Value::Bool(flag)),
                _ => None,
            };
            if let Some(value) = short { out.insert(key, value); }
        }
    }
    out
}

/// What `ha_service` was asked to do, once checked.
#[derive(Clone, Debug, PartialEq)]
pub struct Call { pub domain: String, pub service: String, pub entity: Option<String>, pub data: serde_json::Map<String, Value> }

fn parsed(domain: &str, service: &str, entity: Option<&str>, data: Option<Value>) -> Result<Call, String> {
    let domain = domain.trim();
    let service = service.trim();
    if !valid_name(domain) { return Err("That isn't a Home Assistant domain".into()); }
    if !valid_name(service) { return Err("That isn't a Home Assistant service".into()); }
    let entity = match entity.map(str::trim).filter(|text| !text.is_empty()) {
        None => None,
        Some(text) if valid_entity(text) => Some(text.to_owned()),
        Some(_) => return Err("That isn't a Home Assistant entity id".into()),
    };
    Ok(Call { domain: domain.to_owned(), service: service.to_owned(), entity, data: clean_data(data) })
}

/// What Home Assistant answered: the number of states it changed (services return one per entity).
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Outcome { pub changed: usize }

/// The client's own error strings, the same as `home_assistant.rs`, so the Settings page reads alike.
fn client() -> reqwest::Client {
    reqwest::Client::builder().timeout(std::time::Duration::from_secs(8)).connect_timeout(std::time::Duration::from_secs(5))
        .user_agent("Core (Home Assistant bridge)").build().unwrap_or_default()
}

fn refused(status: reqwest::StatusCode) -> String {
    match status.as_u16() {
        400 => "Home Assistant didn't accept that request".into(),
        401 | 403 => "Home Assistant didn't accept the token".into(),
        404 => "That isn't Home Assistant's address".into(),
        code => format!("Home Assistant answered {code}"),
    }
}

/// The address as the player typed it: http or https, no sign-in in it (same rule as the bridge; repeated
/// here so the HA modules only share the vault, not private helpers).
fn base(address: &str) -> Result<reqwest::Url, String> {
    let text = address.trim();
    let text = if text.contains("://") { text.to_owned() } else { format!("http://{text}") };
    let mut url = reqwest::Url::parse(&text).map_err(|_| "That address doesn't look right".to_owned())?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() {
        return Err("That address doesn't look right".into());
    }
    url.set_path("/");
    url.set_query(None);
    url.set_fragment(None);
    Ok(url)
}

/// Calls a Home Assistant service: POST `api/services/<domain>/<service>` with `{"entity_id": ...}` plus
/// any service data. Without an entity the whole domain is addressed (a script or scene needs none).
pub async fn service(address: &str, domain: &str, service: &str, entity: Option<&str>, data: Option<Value>) -> Result<Outcome, String> {
    let call = parsed(domain, service, entity, data)?;
    let token = super::vault::get(super::home_assistant::TOKEN).ok_or_else(|| "Add your access token first".to_owned())?;
    let url = base(address)?
        .join(&format!("api/services/{}/{}", call.domain, call.service))
        .map_err(|_| "That address doesn't look right".to_owned())?;
    let mut body = call.data;
    if let Some(entity) = call.entity { body.insert("entity_id".into(), Value::String(entity)); }
    let response = client().post(url).bearer_auth(&token).json(&Value::Object(body)).send().await
        .map_err(|_| "Home Assistant didn't answer".to_owned())?;
    if !response.status().is_success() { return Err(refused(response.status())); }
    // 2xx: HA answers with the list of states it changed; empty for a script or scene.
    let changed = match response.json::<Value>().await {
        Ok(Value::Array(states)) => states.len(),
        _ => 0,
    };
    Ok(Outcome { changed })
}

/// One entity's state as Home Assistant reports it (GET `api/states/<entity>`). Only `state` and a short
/// `friendly_name` come back: nothing else in the attributes leaves the house.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EntityState { pub state: String, pub name: Option<String> }

/// Reads one entity's state. The entity id goes through `valid_entity` before it reaches the URL.
pub async fn entity_state(address: &str, entity: &str) -> Result<EntityState, String> {
    let entity = entity.trim();
    if !valid_entity(entity) { return Err("That isn't a Home Assistant entity id".into()); }
    let token = super::vault::get(super::home_assistant::TOKEN).ok_or_else(|| "Add your access token first".to_owned())?;
    let url = base(address)?.join(&format!("api/states/{entity}")).map_err(|_| "That address doesn't look right".to_owned())?;
    let response = client().get(url).bearer_auth(&token).send().await
        .map_err(|_| "Home Assistant didn't answer".to_owned())?;
    if !response.status().is_success() { return Err(refused(response.status())); }
    let body: Value = response.json().await.map_err(|_| "Home Assistant didn't answer".to_owned())?;
    let state = body.get("state").and_then(Value::as_str).unwrap_or("unknown");
    let state: String = state.chars().filter(|c| !c.is_control()).take(40).collect();
    let name = body.get("attributes").and_then(|attrs| attrs.get("friendly_name")).and_then(Value::as_str)
        .map(|text| text.chars().take(60).collect());
    Ok(EntityState { state, name })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_plain_names_are_accepted() {
        assert!(valid_name("light"));
        assert!(valid_name("turn_on"));
        assert!(valid_name("media_player"));
        assert!(!valid_name(""));
        assert!(!valid_name("light/../config"));
        assert!(!valid_name("light on"));
        assert!(!valid_name(&"a".repeat(41)));
        assert!(!valid_name("turn-on"));
    }

    #[test]
    fn only_entity_ids_are_accepted() {
        assert!(valid_entity("light.desk_lamp"));
        assert!(valid_entity("script.bedtime"));
        assert!(valid_entity("media_player.living_room_tv"));
        assert!(valid_entity("light.lamp.kitchen"));
        assert!(!valid_entity("light"));
        assert!(!valid_entity(""));
        assert!(!valid_entity(".lamp"));
        assert!(!valid_entity("light."));
        assert!(!valid_entity("light.desk lamp"));
        assert!(!valid_entity("light.desk/lamp"));
        assert!(!valid_entity("light.desk\nlamp"));
    }

    #[test]
    fn service_data_is_flat_and_short() {
        let call = parsed("light", "turn_on", Some("light.desk_lamp"), Some(json!({"brightness": 128, "transition": 2, "nested": {"a": 1}, "bad key": 1, "long": "x".repeat(600)}))).unwrap();
        assert_eq!(call.domain, "light");
        assert_eq!(call.service, "turn_on");
        assert_eq!(call.entity.as_deref(), Some("light.desk_lamp"));
        assert!(call.data.contains_key("brightness"));
        assert!(call.data.contains_key("transition"));
        assert!(!call.data.contains_key("nested"));
        assert!(!call.data.contains_key("bad key"));
        assert!(!call.data.contains_key("long"));
    }

    #[test]
    fn a_script_needs_no_entity() {
        let call = parsed("script", "bedtime", None, None).unwrap();
        assert_eq!(call.entity, None);
        assert!(call.data.is_empty());
    }

    #[test]
    fn bad_requests_are_refused_before_any_network() {
        assert!(parsed("light/..", "turn_on", Some("light.desk_lamp"), None).is_err());
        assert!(parsed("light", "turn on", Some("light.desk_lamp"), None).is_err());
        assert!(parsed("light", "turn_on", Some("light desk"), None).is_err());
        assert!(parsed("light", "turn_on", Some("light"), None).is_err());
    }
}
