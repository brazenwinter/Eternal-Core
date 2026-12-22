//! Core 2.0.0: refuse a settings save that would empty them. In 1.4.0 an overlay window saved
//! `{aster:{eternal:{...}}}` over the real settings; any save that drops most of what was there is refused.

use crate::store::Settings;
use serde_json::Value;

fn keys(value: Option<&Value>) -> usize { value.and_then(Value::as_object).map_or(0, |map| map.len()) }

pub(crate) fn looks_like_reset(previous: &Settings, next: &Settings) -> bool {
    // Still the first-run settings (src/firstRun.json): nothing of the user's to lose, so the first save goes through.
    if previous.aster == Settings::default().aster { return false; }
    aster_looks_reset(previous.aster.as_ref(), next.aster.as_ref())
}

/// The same test on settings as plain JSON (the backup's copies): `settings.aster` before and after.
pub(crate) fn json_looks_reset(previous: &Value, next: &Value) -> bool {
    aster_looks_reset(previous.get("aster"), next.get("aster"))
}

fn aster_looks_reset(before: Option<&Value>, after: Option<&Value>) -> bool {
    let had_guides = before.and_then(|a| a.get("completedGuides")).and_then(Value::as_array).is_some_and(|g| !g.is_empty());
    let has_guides = after.and_then(|a| a.get("completedGuides")).is_some();
    if had_guides && !has_guides { return true; }
    let (eternal_before, eternal_after) = (keys(before.and_then(|a| a.get("eternal"))), keys(after.and_then(|a| a.get("eternal"))));
    if eternal_before >= 4 && eternal_after * 2 < eternal_before { return true; }
    let (aster_before, aster_after) = (keys(before), keys(after));
    aster_before >= 8 && aster_after * 3 < aster_before
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn with(aster: Value) -> Settings { Settings { aster: Some(aster), ..Default::default() } }
    #[test]
    fn a_wiped_save_is_refused() {
        let real = with(json!({"completedGuides": ["home"], "eternal": {"a":1,"b":2,"c":3,"d":4}, "x":1}));
        assert!(looks_like_reset(&real, &with(json!({"eternal": {"healthControllers": []}}))));
        assert!(!looks_like_reset(&real, &with(json!({"completedGuides": ["home"], "eternal": {"a":1,"b":2,"c":3,"d":5}, "x":2}))));
        assert!(!looks_like_reset(&Settings::default(), &with(json!({"eternal": {}}))));
    }
}
