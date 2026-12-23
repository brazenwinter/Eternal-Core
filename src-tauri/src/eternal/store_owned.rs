#![cfg_attr(not(windows), allow(dead_code))]
//! Core 2.5.0 (the 2.4.0 tour, "We need to perfect buying games"): what the Steam account owns right now, for Buy's
//! after-buy check. Steam's owned-games list (steam_owns, 1.4.0) never lists DLC and can lag a purchase by minutes;
//! the store's own list (dynamicstore/userdata, which the DLC page already reads through Core's Steam web sign-in,
//! steam_web_read.rs) lists games, DLC and packages within seconds of paying, and the wishlist with them.
//!
//! The frontend asks every 10 s while Core's store window is open and for 10 minutes after it closes
//! (storefront/afterBuy.ts). Each answer is only "which of these ids", never the whole list, and nothing of it is
//! logged but counts and the asked ids.

use serde::Serialize;
use serde_json::Value;

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct OwnedNow {
    /// The asked app ids (games and DLC) the account owns.
    pub apps: Vec<u32>,
    /// The asked package ids (bundles) the account owns.
    pub packages: Vec<u32>,
    /// The asked app ids on the wishlist.
    pub wishlist: Vec<u32>,
}

fn ids(value: &Value, key: &str) -> Vec<u32> {
    value[key].as_array().into_iter().flatten().filter_map(Value::as_u64).filter_map(|id| u32::try_from(id).ok()).collect()
}

/// Which of the asked ids the store's list holds. None when the list came back empty (signed out) or unreadable,
/// which the frontend counts as "can't tell yet", never as "not owned".
pub fn pick(body: &str, apps: &[u32], packages: &[u32]) -> Option<OwnedNow> {
    let value: Value = serde_json::from_str(body).ok()?;
    let (owned_apps, owned_packages, wishlist) = (ids(&value, "rgOwnedApps"), ids(&value, "rgOwnedPackages"), ids(&value, "rgWishlist"));
    if owned_apps.is_empty() && owned_packages.is_empty() { return None; }
    Some(OwnedNow {
        apps: apps.iter().copied().filter(|id| owned_apps.contains(id)).collect(),
        packages: packages.iter().copied().filter(|id| owned_packages.contains(id)).collect(),
        wishlist: apps.iter().copied().filter(|id| wishlist.contains(id)).collect(),
    })
}

/// Reads the store's list once with Core's Steam web sign-in.
pub async fn now(app: &tauri::AppHandle, apps: Vec<u32>, packages: Vec<u32>) -> Option<OwnedNow> {
    let apps: Vec<u32> = apps.into_iter().filter(|id| *id > 0).take(200).collect();
    let packages: Vec<u32> = packages.into_iter().filter(|id| *id > 0).take(50).collect();
    #[cfg(windows)]
    {
        let body = match super::steam_web_read::read(app, super::steam_web_read::Page::OwnedIds).await {
            Ok(body) => body,
            Err(why) => { crate::log::info(&format!("[core] buy: owned list unread ({why})")); return None; }
        };
        let found = pick(&body, &apps, &packages);
        match &found {
            Some(found) => crate::log::info(&format!("[core] buy: owned check: {} of {} asked owned{}", found.apps.len() + found.packages.len(),
                apps.len() + packages.len(), if found.apps.is_empty() && found.packages.is_empty() { "" } else { " now" })),
            None => crate::log::info("[core] buy: owned check: the store's list came back empty (signed out?)"),
        }
        found
    }
    #[cfg(not(windows))]
    { let _ = (app, apps, packages); None }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_only_the_asked_ids() {
        let body = r#"{"rgOwnedApps":[10,20,1145360],"rgOwnedPackages":[54029],"rgWishlist":[400,500]}"#;
        assert_eq!(pick(body, &[20, 30, 400], &[54029, 1]), Some(OwnedNow { apps: vec![20], packages: vec![54029], wishlist: vec![400] }));
    }

    #[test]
    fn an_empty_list_is_cant_tell_not_unowned() {
        assert_eq!(pick(r#"{"rgOwnedApps":[],"rgOwnedPackages":[]}"#, &[10], &[]), None);
        assert_eq!(pick("not json", &[10], &[]), None);
    }
}
