use serde::Serialize;

use super::{content_url, YouTubeMusicItem};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Entry {
    pub(super) id: String,
    pub(super) uri: String,
    pub(super) title: String,
    pub(super) artist: Option<String>,
    pub(super) art: Option<String>,
    pub(super) can_remove: bool,
    /// Core 2.4.0: its length in seconds, where the list gave it (the bar shows it before the song opens).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) seconds: Option<f64>,
    /// Core 2.4.0: one of your uploads (plays in Core's YouTube Music page, same queue).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub(super) upload: bool,
}

#[derive(Default, Clone)]
pub(super) struct Order {
    pub(super) current: Option<Entry>,
    pub(super) next: Vec<Entry>,
    previous: Vec<Entry>,
}

impl Order {
    pub(super) fn start(items: &[YouTubeMusicItem], path: &str) -> Self {
        let entries: Vec<_> = items
            .iter()
            .filter(|item| item.kind == "track")
            .filter_map(|item| content_url(&item.path).map(|url| (item, url)))
            .filter(|(_, url)| url.path() == "/watch")
            .map(|(item, url)| Entry {
                id: item.id.clone(),
                uri: format!("/watch?{}", url.query().unwrap_or_default()),
                title: item.title.clone(),
                artist: item.subtitle.clone(),
                art: item.art.clone(),
                can_remove: true,
                seconds: item.seconds.filter(|value| value.is_finite() && *value > 0.),
                upload: item.upload.unwrap_or(false),
            })
            .collect();
        let Some(position) = entries.iter().position(|item| item.uri == path) else {
            return Self::default();
        };
        let mut previous = entries;
        let mut next = previous.split_off(position);
        let mut selected = next.remove(0);
        selected.can_remove = false;
        Self {
            current: Some(selected),
            next,
            previous,
        }
    }

    pub(super) fn previous(&mut self) -> bool {
        let Some(mut prev) = self.previous.pop() else {
            return false;
        };
        prev.can_remove = false;
        if let Some(mut old) = self.current.replace(prev) {
            old.can_remove = true;
            self.next.insert(0, old);
        }
        true
    }

    pub(super) fn rewind(&mut self) {
        while self.previous() {}
    }

    pub(super) fn advance(&mut self, pos: usize) {
        let mut selected = self.next.remove(pos);
        selected.can_remove = false;
        if let Some(mut old) = self.current.replace(selected) {
            old.can_remove = true;
            self.previous.push(old);
        }
    }
    pub(super) fn locate(&self, id: &str, uri: &str) -> Option<usize> {
        self.next
            .iter()
            .position(|entry| entry.id == id && entry.uri == uri)
    }

    pub(super) fn remove(&mut self, position: usize) {
        self.next.remove(position);
    }

    pub(super) fn select(&mut self, position: usize) {
        for _ in 0..=position {
            self.advance(0);
        }
    }

    /// Core 2.4.0: puts `entry` into Up next at `position` (0: plays next).
    pub(super) fn insert(&mut self, position: usize, mut entry: Entry) {
        entry.can_remove = true;
        let position = position.min(self.next.len());
        self.next.insert(position, entry);
    }

    /// Core 2.4.0: moves Up next's `from` to `to` (Hold A on the full player's Up next).
    pub(super) fn move_entry(&mut self, from: usize, to: usize) -> bool {
        if from >= self.next.len() { return false; }
        let entry = self.next.remove(from);
        let to = to.min(self.next.len());
        self.next.insert(to, entry);
        true
    }

    /// Core 2.4.0: a cheap fingerprint of what's queued (the player sends the queue again only when it changes).
    pub(super) fn signature(&self) -> u64 {
        use std::hash::{Hash, Hasher};
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        self.current.as_ref().map(|entry| entry.id.as_str()).hash(&mut hasher);
        for entry in &self.next { entry.id.hash(&mut hasher); }
        self.previous.len().hash(&mut hasher);
        hasher.finish()
    }

    pub(super) fn snapshot(&self) -> serde_json::Value {
        serde_json::json!({ "current":self.current, "next":self.next })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn track(id: &str, video: &str) -> YouTubeMusicItem {
        YouTubeMusicItem {
            id: id.into(),
            title: id.into(),
            section: None, description: None, background: None, portrait: None,
            subtitle: None,
            art: None,
            kind: "track".into(),
            more: None,
            path: format!("/watch?v={video}"),
            seconds: None,
            upload: None,
        }
    }

    #[test]
    fn going_to_one_occurrence_and_removing_another_preserves_the_other_entries() {
        let items = [
            track("A", "aaaaaaaaaaa"),
            track("B", "bbbbbbbbbbb"),
            track("C", "bbbbbbbbbbb"),
            track("D", "ddddddddddd"),
        ];
        let mut order = Order::start(&items, &items[0].path);
        let duplicate = order.locate("C", &items[2].path).unwrap();
        assert_eq!(duplicate, 1);
        assert!(order.locate("C", &items[3].path).is_none());
        order.remove(duplicate);
        assert_eq!(
            order
                .next
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            ["B", "D"]
        );
        order.select(0);
        assert_eq!(order.current.unwrap().id, "B");
        assert_eq!(order.next[0].id, "D");
    }

    fn ids(order: &Order) -> Vec<&str> { order.next.iter().map(|item| item.id.as_str()).collect() }

    #[test]
    fn play_next_add_move_and_remove_keep_the_rest_in_order() {
        let items = [track("A", "aaaaaaaaaaa"), track("B", "bbbbbbbbbbb"), track("C", "ccccccccccc"), track("D", "ddddddddddd")];
        let mut order = Order::start(&items, &items[0].path);
        let entry = |id: &str| Entry { id: id.into(), uri: "/watch?v=eeeeeeeeeee".into(), title: id.into(), artist: None, art: None, can_remove: false, seconds: None, upload: false };
        order.insert(0, entry("N"));
        assert_eq!(ids(&order), ["N", "B", "C", "D"]);
        assert!(order.next[0].can_remove);
        order.insert(usize::MAX, entry("Z"));
        assert_eq!(ids(&order), ["N", "B", "C", "D", "Z"]);
        assert!(order.move_entry(4, 1));
        assert_eq!(ids(&order), ["N", "Z", "B", "C", "D"]);
        assert!(!order.move_entry(9, 0));
        let before = order.signature();
        order.remove(order.locate("C", "/watch?v=ccccccccccc").unwrap());
        assert_eq!(ids(&order), ["N", "Z", "B", "D"]);
        assert_ne!(before, order.signature());
        order.select(1);
        assert_eq!(order.current.as_ref().unwrap().id, "Z");
        assert_eq!(ids(&order), ["B", "D"]);
    }
}
