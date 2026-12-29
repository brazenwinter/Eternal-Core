//! Core 3.1.0 (emulation item 1, saves that follow you): the rules that decide, for one game, what happens to its save.
//! Pure, and the only place these rules live, so the tests below (with a fake RomM) are the proof of his rules:
//!
//! - An older save never replaces a newer one without asking him. Core downloads only when this PC's save hasn't
//!   changed since the last sync (or there is none), and uploads only when RomM says it holds nothing newer than what
//!   this PC last synced (RomM's `upload`; the upload itself goes with `overwrite=false`, so RomM refuses it if another
//!   device sent a save meanwhile).
//! - When both sides changed, Core asks which to use and keeps the other: this PC's as a copy in Core's folder, RomM's on
//!   RomM (Core never deletes anything there).
//! - The first sync is careful: Core never sends a game's save up before he has chosen for that game (`chosen`), and a
//!   game whose two saves differ at the first sync is a question, not a guess.
//! - Only the game's own save file moves; save states are never in here.
//!
//! The engine (`step`) runs the decision against a `Remote` (RomM) and `Local` (the save file on this PC) so a fake of
//! each can stand in for the tests.

/// What RomM's negotiate answered for this game's save (Device Sync Protocol: `upload`, `download`, `conflict`,
/// `delete`, `no_op`), or `Nothing` when it listed no operation for the game at all.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Says { NoOp, Download, Upload, Conflict, Delete, Nothing }

impl Says {
    pub fn parse(action: &str) -> Says {
        match action {
            "no_op" => Says::NoOp,
            "download" => Says::Download,
            "upload" => Says::Upload,
            "conflict" => Says::Conflict,
            "delete" => Says::Delete,
            _ => Says::Nothing,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ServerView {
    pub says: Says,
    pub save_id: Option<u64>,
    /// RomM's MD5 of its current save, when it gave one.
    pub hash: Option<String>,
    /// When RomM's save was stored (unix seconds, RomM's clock).
    pub updated_at: Option<i64>,
    /// RomM's file name for its save (where a save with no rule for its name goes on this PC).
    pub file_name: Option<String>,
}

impl ServerView {
    pub fn nothing() -> ServerView { ServerView { says: Says::Nothing, save_id: None, hash: None, updated_at: None, file_name: None } }
}

/// This PC's save file now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LocalView {
    pub hash: String,
    /// Last written (unix seconds, this PC's clock).
    pub modified: i64,
}

/// What Core remembers about the game's save between syncs.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Known {
    /// The MD5 both sides last agreed on (after a download, an upload or a match). None: never synced.
    pub baseline: Option<String>,
    /// When that was (unix seconds).
    pub baseline_at: i64,
    /// He has chosen for this game (or the two sides matched): Core may send its save up from now on.
    pub chosen: bool,
    /// Core 3.4.0 (code check 29): RomM sent a save that was never written here (the write or read-back failed, or the
    /// launch had stopped waiting). RomM counts this PC as having it from the moment it's asked for, so until both sides
    /// agree again nothing goes up by itself: an upload asks first.
    pub unconfirmed: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    /// Before the game starts: bring a newer save down.
    BeforePlay,
    /// After quitting, or at suspend: send this PC's save up.
    AfterPlay,
    /// Before resuming a suspended game: is RomM's save newer than the one the game holds?
    BeforeResume,
}

/// A question for him, on the Options sheet (two rows, each saying what it keeps).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Question {
    /// Both changed since the last sync.
    BothChanged,
    /// The first sync of this game, and the two saves differ.
    FirstSync,
    /// RomM offers a save that looks older than this PC's.
    ServerOlder,
    /// The first time this game's save would go up.
    FirstSend,
    /// A suspended game holds an older save than RomM's.
    NewerThanSuspended,
}

impl Question {
    pub fn id(self) -> &'static str {
        match self {
            Question::BothChanged => "both-changed",
            Question::FirstSync => "first-sync",
            Question::ServerOlder => "server-older",
            Question::FirstSend => "first-send",
            Question::NewerThanSuspended => "newer-than-suspended",
        }
    }
    pub fn from_id(id: &str) -> Option<Question> {
        [Question::BothChanged, Question::FirstSync, Question::ServerOlder, Question::FirstSend, Question::NewerThanSuspended]
            .into_iter().find(|question| question.id() == id)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Decision {
    /// Both sides hold the same save.
    InSync,
    /// Bring RomM's save down (this PC's, if any, is kept as a copy first).
    Download(&'static str),
    /// Send this PC's save up.
    Upload(&'static str),
    Ask(Question),
    /// Nothing to do now, and why.
    Wait(&'static str),
}

/// A save written on this PC more than this long after RomM's copy is "newer" for the older-over-newer check: the two
/// clocks are different machines on one network, so a small difference is no evidence.
pub const CLOCK_SLACK: i64 = 120;

/// The rule, for one game at one moment.
pub fn decide(phase: Phase, local: Option<&LocalView>, server: &ServerView, known: &Known) -> Decision {
    let changed = |local: &LocalView| known.baseline.as_deref() != Some(local.hash.as_str());
    let same_as_server = |local: &LocalView| server.hash.as_deref() == Some(local.hash.as_str());
    if phase == Phase::BeforeResume {
        return match (server.says, local) {
            (Says::Download | Says::Conflict, Some(local)) if !same_as_server(local) => Decision::Ask(Question::NewerThanSuspended),
            _ => Decision::Wait("the suspended game's save is as new as RomM's"),
        };
    }
    match server.says {
        Says::NoOp => match local {
            Some(_) => Decision::InSync,
            None => Decision::Wait("no save on either side yet"),
        },
        Says::Delete => Decision::Wait("RomM no longer lists this save; this PC keeps its own"),
        Says::Nothing | Says::Upload => match local {
            None => Decision::Wait("no save on this PC yet"),
            Some(local) if !changed(local) => Decision::InSync,
            Some(_) if !known.chosen => match phase {
                Phase::AfterPlay => Decision::Ask(Question::FirstSend),
                _ => Decision::Wait("Core sends this game's save only after you choose to"),
            },
            Some(_) if phase == Phase::BeforePlay && server.says == Says::Nothing =>
                Decision::Wait("nothing on RomM yet; the save goes up after you play"),
            Some(_) if known.unconfirmed => Decision::Ask(Question::BothChanged),
            Some(_) => Decision::Upload(if phase == Phase::BeforePlay { "an earlier send didn't finish" } else { "this PC's save is newer" }),
        },
        Says::Download | Says::Conflict => match local {
            None => Decision::Download("RomM has a save and this PC has none"),
            Some(local) if same_as_server(local) => Decision::InSync,
            Some(_) if known.baseline.is_none() => Decision::Ask(Question::FirstSync),
            Some(local) if changed(local) || server.says == Says::Conflict => Decision::Ask(Question::BothChanged),
            Some(_) if phase == Phase::AfterPlay => Decision::Wait("RomM has a newer save; it comes down before the next play"),
            Some(local) if server.updated_at.is_some_and(|at| local.modified > at + CLOCK_SLACK) => Decision::Ask(Question::ServerOlder),
            Some(_) => Decision::Download("RomM's save is newer and this PC's hasn't changed since the last sync"),
        },
    }
}

/// His answer to a question.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pick {
    /// Use RomM's save. This PC's is kept as a copy.
    UseServer,
    /// Keep this PC's save and send it up. RomM's is kept: as a copy here, and on RomM.
    UseLocal,
    /// FirstSend: send it.
    Send,
    /// Decide later: nothing changes on either side.
    Later,
}

impl Pick {
    pub fn parse(text: &str) -> Option<Pick> {
        Some(match text {
            "server" => Pick::UseServer,
            "local" => Pick::UseLocal,
            "send" => Pick::Send,
            "later" => Pick::Later,
            _ => return None,
        })
    }
}

/// What his pick does, in order.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Plan {
    /// Copy this PC's save into Core's kept folder first.
    pub keep_local_copy: bool,
    /// Copy RomM's save into Core's kept folder first (it stays on RomM too).
    pub keep_server_copy: bool,
    pub download: bool,
    pub upload: bool,
    /// He has chosen for this game from now on.
    pub chosen: bool,
}

pub fn plan(pick: Pick) -> Plan {
    match pick {
        Pick::UseServer => Plan { keep_local_copy: true, download: true, chosen: true, ..Plan::default() },
        Pick::UseLocal => Plan { keep_server_copy: true, upload: true, chosen: true, ..Plan::default() },
        Pick::Send => Plan { upload: true, chosen: true, ..Plan::default() },
        Pick::Later => Plan::default(),
    }
}

// ---- The engine, over a remote and a local side ----

/// RomM's answer to an upload.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Sent { Taken, /// 409: another device sent a save meanwhile (or this one hasn't synced RomM's latest).
    Refused }

pub trait Remote {
    fn negotiate(&mut self, local: Option<&LocalView>) -> Result<ServerView, String>;
    /// RomM's save, by id. Marks this device as having synced it.
    fn download(&mut self, save_id: u64) -> Result<Vec<u8>, String>;
    fn upload(&mut self, bytes: &[u8], hash: &str) -> Result<Sent, String>;
}

pub trait Local {
    /// The save file now, with its hash and when it was written.
    fn read(&mut self) -> Option<(Vec<u8>, LocalView)>;
    /// Replaces the save file (through a temporary file).
    fn write(&mut self, bytes: &[u8]) -> Result<(), String>;
    /// Keeps a copy in Core's kept folder (`from` is "pc" or "romm"). Never deletes anything.
    fn keep(&mut self, bytes: &[u8], from: &str) -> Result<(), String>;
    fn now(&self) -> i64;
}

/// What one step did.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Outcome {
    InSync,
    Downloaded(&'static str),
    Uploaded(&'static str),
    Asked(Question),
    Waited(&'static str),
    /// Something failed; nothing was replaced. The reason, for the log.
    Failed(String),
}

fn agreed(known: &mut Known, hash: &str, now: i64) {
    known.baseline = Some(hash.to_owned());
    known.baseline_at = now;
    known.unconfirmed = false;
}

fn download_into(local: &mut dyn Local, remote: &mut dyn Remote, known: &mut Known, save_id: u64, keep_local: bool) -> Result<(), String> {
    let bytes = remote.download(save_id)?;
    // From here RomM counts this PC as having its save; it's only so once written and read back (code check 29).
    known.unconfirmed = true;
    if bytes.is_empty() { return Err("RomM sent an empty save".into()); }
    if keep_local {
        if let Some((current, _)) = local.read() { local.keep(&current, "pc")?; }
    }
    local.write(&bytes)?;
    let hash = local.read().map(|(_, view)| view.hash).ok_or("the new save couldn't be read back")?;
    if hash != super::md5::hex(&bytes) { return Err("the new save didn't read back as RomM sent it".into()); }
    agreed(known, &hash, local.now());
    Ok(())
}

/// One sync of one game: decides, then does it. Never replaces a file it hasn't kept a copy of when that file differs
/// from the last agreed save.
pub fn step(phase: Phase, known: &mut Known, remote: &mut dyn Remote, local: &mut dyn Local) -> Outcome {
    let current = local.read();
    let view = current.as_ref().map(|(_, view)| view.clone());
    let server = match remote.negotiate(view.as_ref()) {
        Ok(server) => server,
        Err(error) => return Outcome::Failed(error),
    };
    match decide(phase, view.as_ref(), &server, known) {
        // The two sides agreeing is not his choice: the first send of a game still asks (FirstSend).
        Decision::InSync => {
            if let Some(view) = &view { agreed(known, &view.hash, local.now()); }
            Outcome::InSync
        }
        Decision::Wait(why) => Outcome::Waited(why),
        Decision::Ask(question) => Outcome::Asked(question),
        Decision::Download(why) => {
            let Some(save_id) = server.save_id else { return Outcome::Failed("RomM named no save to download".into()) };
            // A save that differs from the last agreed one is kept before it's replaced (a rule can't reach here with a
            // changed save, but the copy costs little).
            let keep = view.as_ref().is_some_and(|view| known.baseline.as_deref() != Some(view.hash.as_str()));
            match download_into(local, remote, known, save_id, keep) {
                Ok(()) => Outcome::Downloaded(why),
                Err(error) => Outcome::Failed(error),
            }
        }
        Decision::Upload(why) => {
            let Some((bytes, view)) = current else { return Outcome::Failed("the save file is gone".into()) };
            if bytes.is_empty() { return Outcome::Failed("this PC's save is empty, so it isn't sent".into()); } // Core 3.3.0
            match remote.upload(&bytes, &view.hash) {
                Ok(Sent::Taken) => { agreed(known, &view.hash, local.now()); Outcome::Uploaded(why) }
                // RomM changed meanwhile: now both changed.
                Ok(Sent::Refused) => Outcome::Asked(Question::BothChanged),
                Err(error) => Outcome::Failed(error),
            }
        }
    }
}

/// Carries out his pick. Keeps copies before anything is replaced; never deletes anything on either side.
pub fn apply(pick: Pick, known: &mut Known, remote: &mut dyn Remote, local: &mut dyn Local) -> Outcome {
    let plan = plan(pick);
    if plan == Plan::default() { return Outcome::Waited("decided later"); }
    let current = local.read();
    let view = current.as_ref().map(|(_, view)| view.clone());
    let server = match remote.negotiate(view.as_ref()) {
        Ok(server) => server,
        Err(error) => return Outcome::Failed(error),
    };
    if plan.download {
        let Some(save_id) = server.save_id else { return Outcome::Failed("RomM has no save for this game now".into()) };
        return match download_into(local, remote, known, save_id, plan.keep_local_copy) {
            Ok(()) => { known.chosen = true; Outcome::Downloaded("his choice: RomM's save") }
            Err(error) => Outcome::Failed(error),
        };
    }
    if plan.upload {
        let Some((bytes, view)) = current else { return Outcome::Failed("this PC has no save for it".into()) };
        if bytes.is_empty() { return Outcome::Failed("this PC's save is empty, so it isn't sent".into()); } // Core 3.3.0
        // RomM's current save comes down into the kept folder first: it stays on RomM too, and RomM then counts this
        // device as having synced its latest, so the upload below is a new version on top, not a replacement.
        if plan.keep_server_copy {
            if let Some(save_id) = server.save_id.filter(|_| server.hash.as_deref() != Some(view.hash.as_str())) {
                match remote.download(save_id) {
                    Ok(theirs) => if let Err(error) = local.keep(&theirs, "romm") { return Outcome::Failed(error); },
                    Err(error) => return Outcome::Failed(error),
                }
            }
        }
        return match remote.upload(&bytes, &view.hash) {
            Ok(Sent::Taken) => { agreed(known, &view.hash, local.now()); known.chosen = true; Outcome::Uploaded("his choice: this PC's save") }
            Ok(Sent::Refused) => Outcome::Asked(Question::BothChanged),
            Err(error) => Outcome::Failed(error),
        };
    }
    Outcome::Waited("nothing to do")
}

#[cfg(test)]
mod tests {
    use super::*;

    // ---- A fake RomM with the Device Sync Protocol's rules for one game and one slot ----

    #[derive(Default)]
    struct FakeRomm {
        /// Every version, oldest first: (id, bytes, hash, at). Never removed: RomM keeps history.
        versions: Vec<(u64, Vec<u8>, String, i64)>,
        /// The hash each device last synced.
        synced: std::collections::HashMap<&'static str, String>,
        clock: i64,
    }

    impl FakeRomm {
        fn current(&self) -> Option<&(u64, Vec<u8>, String, i64)> { self.versions.last() }
        /// Another device (the Thor) uploads, as Amber would.
        fn thor_uploads(&mut self, bytes: &[u8]) {
            self.clock += 10_000;
            let hash = crate::eternal::saves::md5::hex(bytes);
            let id = self.versions.len() as u64 + 1;
            self.versions.push((id, bytes.to_vec(), hash.clone(), self.clock));
            self.synced.insert("thor", hash);
        }
        fn negotiate_for(&self, device: &'static str, local: Option<&LocalView>) -> ServerView {
            let Some((id, _, hash, at)) = self.current() else {
                return if local.is_some() { ServerView { says: Says::Upload, ..ServerView::nothing() } } else { ServerView::nothing() };
            };
            let view = |says| ServerView { says, save_id: Some(*id), hash: Some(hash.clone()), updated_at: Some(*at), file_name: None };
            let synced = self.synced.get(device);
            match local {
                None => view(Says::Download),
                Some(local) if &local.hash == hash => view(Says::NoOp),
                Some(_) if synced == Some(hash) => ServerView { says: Says::Upload, ..ServerView::nothing() },
                Some(local) if synced == Some(&local.hash) => view(Says::Download),
                Some(_) => view(Says::Conflict),
            }
        }
    }

    struct Pc<'a> { romm: &'a mut FakeRomm, uploads: usize }

    impl Remote for Pc<'_> {
        fn negotiate(&mut self, local: Option<&LocalView>) -> Result<ServerView, String> { Ok(self.romm.negotiate_for("pc", local)) }
        fn download(&mut self, save_id: u64) -> Result<Vec<u8>, String> {
            let (_, bytes, hash, _) = self.romm.versions.iter().find(|version| version.0 == save_id).cloned().ok_or("no such save")?;
            self.romm.synced.insert("pc", hash);
            Ok(bytes)
        }
        fn upload(&mut self, bytes: &[u8], hash: &str) -> Result<Sent, String> {
            // overwrite=false with a device: refused unless this device synced RomM's latest (or there is none).
            if let Some((_, _, current, _)) = self.romm.current() {
                if self.romm.synced.get("pc") != Some(current) { return Ok(Sent::Refused); }
            }
            self.romm.clock += 10_000;
            let id = self.romm.versions.len() as u64 + 1;
            self.romm.versions.push((id, bytes.to_vec(), hash.to_owned(), self.romm.clock));
            self.romm.synced.insert("pc", hash.to_owned());
            self.uploads += 1;
            Ok(Sent::Taken)
        }
    }

    #[derive(Default)]
    struct Disk { file: Option<(Vec<u8>, i64)>, kept: Vec<(Vec<u8>, String)>, clock: i64 }

    impl Disk {
        fn play(&mut self, bytes: &[u8]) { self.clock += 600; self.file = Some((bytes.to_vec(), self.clock)); }
        fn bytes(&self) -> Option<&[u8]> { self.file.as_ref().map(|(bytes, _)| bytes.as_slice()) }
    }

    impl Local for Disk {
        fn read(&mut self) -> Option<(Vec<u8>, LocalView)> {
            self.file.as_ref().map(|(bytes, at)| (bytes.clone(), LocalView { hash: crate::eternal::saves::md5::hex(bytes), modified: *at }))
        }
        fn write(&mut self, bytes: &[u8]) -> Result<(), String> { self.clock += 1; self.file = Some((bytes.to_vec(), self.clock)); Ok(()) }
        fn keep(&mut self, bytes: &[u8], from: &str) -> Result<(), String> { self.kept.push((bytes.to_vec(), from.to_owned())); Ok(()) }
        fn now(&self) -> i64 { self.clock }
    }

    #[test]
    fn the_first_sync_waits_for_the_thor_and_never_sends_before_he_chooses() {
        let mut romm = FakeRomm::default();
        let mut disk = Disk::default();
        let mut known = Known::default();
        disk.play(b"pc progress");
        // Before he chooses, nothing goes up: before play it waits, after play it asks.
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        assert!(matches!(step(Phase::BeforePlay, &mut known, &mut pc, &mut disk), Outcome::Waited(_)));
        assert_eq!(step(Phase::AfterPlay, &mut known, &mut pc, &mut disk), Outcome::Asked(Question::FirstSend));
        assert_eq!(pc.uploads, 0);
        assert!(romm.versions.is_empty());
        // "Not now" changes nothing.
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        assert!(matches!(apply(Pick::Later, &mut known, &mut pc, &mut disk), Outcome::Waited(_)));
        assert!(romm.versions.is_empty() && !known.chosen);
    }

    #[test]
    fn a_game_that_came_down_from_romm_still_asks_before_its_first_send() {
        let mut romm = FakeRomm::default();
        romm.thor_uploads(b"thor save");
        let mut disk = Disk::default();
        let mut known = Known::default();
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        step(Phase::BeforePlay, &mut known, &mut pc, &mut disk);
        disk.play(b"tv progress");
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        assert_eq!(step(Phase::AfterPlay, &mut known, &mut pc, &mut disk), Outcome::Asked(Question::FirstSend));
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        assert!(matches!(apply(Pick::Send, &mut known, &mut pc, &mut disk), Outcome::Uploaded(_)));
        assert_eq!(romm.current().unwrap().1, b"tv progress");
    }

    #[test]
    fn the_thors_save_comes_down_when_this_pc_has_none() {
        let mut romm = FakeRomm::default();
        romm.thor_uploads(b"thor save");
        let mut disk = Disk::default();
        let mut known = Known::default();
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        assert!(matches!(step(Phase::BeforePlay, &mut known, &mut pc, &mut disk), Outcome::Downloaded(_)));
        assert_eq!(disk.bytes(), Some(&b"thor save"[..]));
        assert!(disk.kept.is_empty());
    }

    #[test]
    fn a_first_sync_with_two_different_saves_asks_and_keeps_the_other() {
        let mut romm = FakeRomm::default();
        romm.thor_uploads(b"thor save");
        let mut disk = Disk::default();
        disk.play(b"old pc save");
        let mut known = Known::default();
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        assert_eq!(step(Phase::BeforePlay, &mut known, &mut pc, &mut disk), Outcome::Asked(Question::FirstSync));
        assert_eq!(disk.bytes(), Some(&b"old pc save"[..]), "nothing replaced before he answers");
        // He takes the Thor's: this PC's is kept as a copy.
        assert!(matches!(apply(Pick::UseServer, &mut known, &mut pc, &mut disk), Outcome::Downloaded(_)));
        assert_eq!(disk.bytes(), Some(&b"thor save"[..]));
        assert_eq!(disk.kept, vec![(b"old pc save".to_vec(), "pc".to_owned())]);
        assert!(known.chosen);
    }

    #[test]
    fn keeping_this_pcs_save_keeps_romms_too_and_adds_a_version_on_top() {
        let mut romm = FakeRomm::default();
        romm.thor_uploads(b"thor save");
        let mut disk = Disk::default();
        disk.play(b"pc save");
        let mut known = Known::default();
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        assert!(matches!(apply(Pick::UseLocal, &mut known, &mut pc, &mut disk), Outcome::Uploaded(_)));
        assert_eq!(disk.kept, vec![(b"thor save".to_vec(), "romm".to_owned())]);
        // RomM still has the Thor's save in its history, and this PC's on top.
        assert_eq!(romm.versions.len(), 2);
        assert_eq!(romm.versions[0].1, b"thor save");
        assert_eq!(romm.versions[1].1, b"pc save");
    }

    #[test]
    fn a_round_trip_thor_to_tv_and_back() {
        let mut romm = FakeRomm::default();
        romm.thor_uploads(b"thor 1");
        let mut disk = Disk::default();
        let mut known = Known::default();
        // TV: pull, play, push (he chose by playing the downloaded save: a download that matched counts as agreed).
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        step(Phase::BeforePlay, &mut known, &mut pc, &mut disk);
        known.chosen = true; // he chose "Send it" the first time (FirstSend), as the sheet would record
        disk.play(b"tv 1");
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        assert!(matches!(step(Phase::AfterPlay, &mut known, &mut pc, &mut disk), Outcome::Uploaded(_)));
        assert_eq!(romm.current().unwrap().1, b"tv 1");
        // The Thor plays on; the TV pulls it next time without asking (this PC's save didn't change since).
        romm.synced.insert("thor", romm.current().unwrap().2.clone());
        romm.thor_uploads(b"thor 2");
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        assert!(matches!(step(Phase::BeforePlay, &mut known, &mut pc, &mut disk), Outcome::Downloaded(_)));
        assert_eq!(disk.bytes(), Some(&b"thor 2"[..]));
    }

    #[test]
    fn both_changed_asks_and_replaces_nothing() {
        let mut romm = FakeRomm::default();
        romm.thor_uploads(b"thor 1");
        let mut disk = Disk::default();
        let mut known = Known::default();
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        step(Phase::BeforePlay, &mut known, &mut pc, &mut disk);
        known.chosen = true;
        // Both play without syncing in between.
        romm.thor_uploads(b"thor 2");
        disk.play(b"tv offline");
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        assert_eq!(step(Phase::AfterPlay, &mut known, &mut pc, &mut disk), Outcome::Asked(Question::BothChanged));
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        assert_eq!(step(Phase::BeforePlay, &mut known, &mut pc, &mut disk), Outcome::Asked(Question::BothChanged));
        assert_eq!(disk.bytes(), Some(&b"tv offline"[..]));
        assert_eq!(romm.current().unwrap().1, b"thor 2");
    }

    #[test]
    fn an_upload_refused_because_romm_moved_on_becomes_a_question() {
        let mut romm = FakeRomm::default();
        let mut disk = Disk::default();
        let mut known = Known { chosen: true, ..Known::default() };
        disk.play(b"tv");
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        step(Phase::AfterPlay, &mut known, &mut pc, &mut disk);
        // The Thor sends one; RomM's negotiate is out of date by the time the TV uploads (simulated: the TV's view says
        // upload, the upload itself is refused).
        romm.thor_uploads(b"thor");
        disk.play(b"tv 2");
        let mut pc = Pc { romm: &mut romm, uploads: 0 };
        assert_eq!(pc.upload(b"tv 2", &crate::eternal::saves::md5::hex(b"tv 2")), Ok(Sent::Refused));
        assert_eq!(romm.current().unwrap().1, b"thor", "RomM's newer save was not replaced");
    }

    #[test]
    fn an_older_romm_save_never_replaces_a_newer_one_without_asking() {
        let server = ServerView { says: Says::Download, save_id: Some(1), hash: Some("romm".into()), updated_at: Some(1_000), file_name: None };
        let known = Known { baseline: Some("pc".into()), baseline_at: 900, chosen: true, ..Known::default() };
        // This PC's save is unchanged since the last sync but was written well after RomM's copy: ask.
        let pc = LocalView { hash: "pc".into(), modified: 1_000 + CLOCK_SLACK + 1 };
        assert_eq!(decide(Phase::BeforePlay, Some(&pc), &server, &known), Decision::Ask(Question::ServerOlder));
        // Within the clocks' slack it's RomM's newer save.
        let pc = LocalView { hash: "pc".into(), modified: 1_000 };
        assert!(matches!(decide(Phase::BeforePlay, Some(&pc), &server, &known), Decision::Download(_)));
        // A changed save is never replaced, whatever the times say.
        let pc = LocalView { hash: "pc changed".into(), modified: 10 };
        assert_eq!(decide(Phase::BeforePlay, Some(&pc), &server, &known), Decision::Ask(Question::BothChanged));
        // After play, a newer RomM save waits for the next play.
        let pc = LocalView { hash: "pc".into(), modified: 1_000 };
        assert!(matches!(decide(Phase::AfterPlay, Some(&pc), &server, &known), Decision::Wait(_)));
    }

    #[test]
    fn a_save_romm_sent_that_was_never_written_stops_any_send_by_itself() {
        // Code check 29: RomM counts this PC as synced; its "upload" must not send the old save over the handheld's.
        let server = ServerView { says: Says::Upload, ..ServerView::nothing() };
        let pc = LocalView { hash: "pc changed".into(), modified: 10 };
        let mut known = Known { baseline: Some("pc".into()), baseline_at: 1, chosen: true, unconfirmed: true };
        assert_eq!(decide(Phase::AfterPlay, Some(&pc), &server, &known), Decision::Ask(Question::BothChanged));
        known.unconfirmed = false;
        assert!(matches!(decide(Phase::AfterPlay, Some(&pc), &server, &known), Decision::Upload(_)));
    }

    #[test]
    fn romm_emptying_a_save_never_deletes_this_pcs() {
        let server = ServerView { says: Says::Delete, ..ServerView::nothing() };
        let pc = LocalView { hash: "pc".into(), modified: 1 };
        assert!(matches!(decide(Phase::BeforePlay, Some(&pc), &server, &Known::default()), Decision::Wait(_)));
    }

    #[test]
    fn a_suspended_game_older_than_romm_is_a_question() {
        let server = ServerView { says: Says::Download, save_id: Some(2), hash: Some("thor".into()), updated_at: Some(5), file_name: None };
        let pc = LocalView { hash: "pc".into(), modified: 1 };
        let known = Known { baseline: Some("pc".into()), baseline_at: 1, chosen: true, ..Known::default() };
        assert_eq!(decide(Phase::BeforeResume, Some(&pc), &server, &known), Decision::Ask(Question::NewerThanSuspended));
        let same = ServerView { says: Says::NoOp, ..server };
        assert!(matches!(decide(Phase::BeforeResume, Some(&pc), &same, &known), Decision::Wait(_)));
    }

    #[test]
    fn questions_and_picks_round_trip_their_names() {
        for question in [Question::BothChanged, Question::FirstSync, Question::ServerOlder, Question::FirstSend, Question::NewerThanSuspended] {
            assert_eq!(Question::from_id(question.id()), Some(question));
        }
        assert_eq!(Pick::parse("server"), Some(Pick::UseServer));
        assert_eq!(Pick::parse("delete"), None);
        assert_eq!(Says::parse("no_op"), Says::NoOp);
        assert_eq!(Says::parse("anything"), Says::Nothing);
        // Every pick that replaces something keeps the other first.
        assert!(plan(Pick::UseServer).keep_local_copy);
        assert!(plan(Pick::UseLocal).keep_server_copy);
    }
}
