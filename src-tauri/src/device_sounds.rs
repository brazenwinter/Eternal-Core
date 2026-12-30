//! Request 106: while Aster is open, the sounds Windows plays when a device is connected or disconnected are
//! Aster's own, the same two-note tones as its navigation menu opening and closing. Windows keeps playing them
//! itself, at the moment it always does, games included; Aster only points the two sound events at its files.
//! Windows' own choice is written down first and put back when Aster closes, or, if Aster ends any other way,
//! by a small guard process (the copy of aster.exe started with `--restore-device-sounds-on-exit`), or at the
//! next start. A sound the person had turned off stays off.

use std::path::{Path, PathBuf};
#[cfg(windows)]
use std::{process::{Child, Command, Stdio}, sync::Mutex};

/// Windows' sound events for a device arriving and leaving, and the file Aster gives each.
const EVENTS: [(&str, &str); 2] = [("DeviceConnect", "device-connect.wav"), ("DeviceDisconnect", "device-disconnect.wav")];
/// Windows' own sounds, kept while Aster's are in place. Present means Aster's are in place.
pub(crate) const SAVED: &str = "device-sounds-windows.txt";
pub const GUARD_ARG: &str = "--restore-device-sounds-on-exit";

#[cfg(windows)]
static GUARD: Mutex<Option<Child>> = Mutex::new(None);
/// The record this Aster wrote at start, for its own exit, and the owner mark it wrote in it.
#[cfg(windows)]
static ACTIVE: Mutex<Option<(PathBuf, String)>> = Mutex::new(None);

/// Core 3.4.0: each session marks the record as its own (a line `decode` skips), and its guard restores only a
/// record that still carries that mark. A guard from a session that ended can then no longer delete the record
/// of the session that started after it, which left Aster's sounds in Windows with nothing to put back.
const OWNER: &str = "owner";

fn owner_of(text: &str) -> Option<&str> {
    text.lines().find_map(|line| line.strip_prefix(OWNER)?.strip_prefix('\t'))
}

/// Windows' own defaults for the two events, used when the registry already points at Aster's files and no
/// record of Windows' choice is left (Aster's own path is never saved as "Windows' choice").
fn windows_default(event: &str) -> Option<Saved> {
    let file = match event { "DeviceConnect" => "Windows Hardware Insert.wav", "DeviceDisconnect" => "Windows Hardware Remove.wav", _ => return None };
    let text = format!(r"%SystemRoot%\media\{file}");
    let bytes = text.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect();
    Some(Saved { event: event.to_string(), kind: 2, bytes })
}

/// A registry value that points into `sounds` (Aster's own folder).
fn points_into(bytes: &[u8], sounds: &Path) -> bool {
    let units: Vec<u16> = bytes.chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]])).collect();
    let text = String::from_utf16_lossy(&units).trim_end_matches('\0').to_lowercase();
    let folder = sounds.to_string_lossy().to_lowercase();
    !folder.is_empty() && text.starts_with(&folder)
}

/// A registry value as Windows had it: its type code and raw bytes.
#[derive(Debug, Clone, PartialEq)]
struct Saved { event: String, kind: u32, bytes: Vec<u8> }

fn encode(saved: &[Saved]) -> String {
    saved.iter().map(|value| {
        let hex: String = value.bytes.iter().map(|byte| format!("{byte:02x}")).collect();
        format!("{}\t{}\t{}\n", value.event, value.kind, hex)
    }).collect()
}

fn decode(text: &str) -> Vec<Saved> {
    text.lines().filter_map(|line| {
        let mut parts = line.split('\t');
        let event = parts.next()?;
        if !EVENTS.iter().any(|(name, _)| *name == event) { return None; }
        let kind = parts.next()?.parse().ok()?;
        let hex = parts.next().unwrap_or("");
        if hex.len() % 2 != 0 { return None; }
        let bytes = (0..hex.len()).step_by(2).map(|at| u8::from_str_radix(&hex[at..at + 2], 16).ok()).collect::<Option<Vec<_>>>()?;
        Some(Saved { event: event.to_string(), kind, bytes })
    }).collect()
}

/// A path value: empty (the sound turned off) when it holds nothing but its terminator.
fn is_silent(bytes: &[u8]) -> bool {
    bytes.chunks(2).all(|unit| unit.iter().all(|byte| *byte == 0))
}

// ---- The two tones, rendered like Aster's own cues (sound.ts: tone(), master level 7.2). ----

const RATE: u32 = 48_000;
/// sound.ts CUE_RELEASE.
const RELEASE: f32 = 0.008;
/// sound.ts outputLevel() at full volume.
const MASTER: f32 = 7.2;

/// One sine note: a 6 ms attack to `gain`, an exponential fall to 0.0001 at `dur`, the frequency gliding
/// exponentially from `freq` to `to` meanwhile; the same envelope as tone() in sound.ts.
fn tone(buffer: &mut Vec<f32>, freq: f32, to: f32, dur: f32, gain: f32, delay: f32) {
    let start = (delay * RATE as f32) as usize;
    let total = ((dur + RELEASE) * RATE as f32).ceil() as usize;
    if buffer.len() < start + total { buffer.resize(start + total, 0.0); }
    let mut phase = 0.0f32;
    for index in 0..total {
        let t = index as f32 / RATE as f32;
        let frequency = freq * (to / freq).powf((t / dur).min(1.0));
        phase = (phase + std::f32::consts::TAU * frequency / RATE as f32) % std::f32::consts::TAU;
        let level = if t < 0.006 { gain * t / 0.006 }
            else if t < dur { gain * (0.0001 / gain).powf((t - 0.006) / (dur - 0.006)) }
            else { 0.0001 * (1.0 - (t - dur) / RELEASE).max(0.0) };
        buffer[start + index] += phase.sin() * level * MASTER;
    }
}

/// 16-bit mono PCM WAV.
fn wav(samples: &[f32]) -> Vec<u8> {
    let data = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&RATE.to_le_bytes());
    out.extend_from_slice(&(RATE * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data.to_le_bytes());
    for sample in samples {
        out.extend_from_slice(&((sample.clamp(-0.98, 0.98) * i16::MAX as f32) as i16).to_le_bytes());
    }
    out
}

/// sound.navigationOpen: a device arrives.
fn connect_sound() -> Vec<u8> {
    let mut buffer = Vec::new();
    tone(&mut buffer, 392.0, 523.0, 0.15, 0.068, 0.0);
    tone(&mut buffer, 698.0, 784.0, 0.21, 0.056, 0.052);
    wav(&buffer)
}

/// sound.navigationClose: a device leaves.
fn disconnect_sound() -> Vec<u8> {
    let mut buffer = Vec::new();
    tone(&mut buffer, 784.0, 698.0, 0.125, 0.056, 0.0);
    tone(&mut buffer, 523.0, 392.0, 0.18, 0.063, 0.045);
    wav(&buffer)
}

// ---- Windows' side. ----

#[cfg(windows)]
fn event_key(event: &str) -> String { format!(r"AppEvents\Schemes\Apps\.Default\{event}\.Current") }

#[cfg(windows)]
fn read(event: &str) -> Option<Saved> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let value = RegKey::predef(HKEY_CURRENT_USER).open_subkey(event_key(event)).ok()?.get_raw_value("").ok()?;
    Some(Saved { event: event.to_string(), kind: value.vtype as u32, bytes: value.bytes })
}

#[cfg(windows)]
fn write(event: &str, kind: u32, bytes: Vec<u8>) -> bool {
    use winreg::{enums::{HKEY_CURRENT_USER, KEY_SET_VALUE, REG_EXPAND_SZ, REG_SZ}, RegKey, RegValue};
    let vtype = match kind { 2 => REG_EXPAND_SZ, _ => REG_SZ };
    RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(event_key(event), KEY_SET_VALUE)
        .and_then(|key| key.set_raw_value("", &RegValue { bytes, vtype })).is_ok()
}

#[cfg(windows)]
fn path_value(path: &Path) -> Vec<u8> {
    use std::os::windows::ffi::OsStrExt;
    path.as_os_str().encode_wide().chain([0]).flat_map(u16::to_le_bytes).collect()
}

/// At start: Aster's sounds in place of Windows' for as long as Aster runs. Not for an isolated test profile,
/// which shares the person's Windows settings with the Aster they really use.
#[cfg(windows)]
pub fn start(data: &Path) {
    if crate::isolated_data_dir().is_some() { return; }
    let sounds = data.join("Sounds");
    let rendered = [connect_sound(), disconnect_sound()];
    if std::fs::create_dir_all(&sounds).is_err() { return; }
    for ((_, file), bytes) in EVENTS.iter().zip(rendered) {
        if std::fs::write(sounds.join(file), bytes).is_err() { crate::log::warn("device sounds: could not write Aster's sound files"); return; }
    }
    let saved_path = data.join(SAVED);
    // Still there: Aster ended before putting Windows' back, and what it holds is still Windows' own choice.
    let saved: Vec<Saved> = match std::fs::read_to_string(&saved_path) {
        Ok(text) => {
            let mut saved = decode(&text);
            // Aster 1.3.5: chosen by the person after Aster was ended: that is what comes back now. Core 4.0.0: the record is
            // written again below with this session's mark, so Aster's own write here is left out.
            for value in &mut saved { if let Some(now) = read(&value.event).filter(|now| !is_ours(now)) { *value = now; } }
            saved.retain(|value| !is_silent(&value.bytes));
            if saved.is_empty() { let _ = std::fs::remove_file(&saved_path); return; }
            saved
        }
        // Core 3.5.0 (Aster 1.3.0): a record that is there but can't be read holds Windows' own choice; reading the sounds
        // again as if there were none would let Aster's take its place for good.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => EVENTS.iter().filter_map(|(event, _)| read(event)).filter(|value| !is_silent(&value.bytes)).collect(),
        Err(_) => { crate::log::warn("device sounds: Windows' own can't be read now; left as they are"); return; }
    };
    // Core 3.4.0: a value that already points at Aster's own files is never kept as Windows' choice.
    let saved: Vec<Saved> = saved.into_iter().filter_map(|value| {
        if !points_into(&value.bytes, &sounds) { return Some(value); }
        crate::log::warn(&format!("[core:sounds] {} already pointed at Aster's sound; Windows' default goes back at exit", value.event));
        windows_default(&value.event)
    }).collect();
    if saved.is_empty() { return; }
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |since| since.as_nanos());
    let token = format!("{}-{nanos:x}", std::process::id());
    let temporary = saved_path.with_extension("txt.tmp");
    let written = std::fs::write(&temporary, format!("{OWNER}\t{token}\n{}", encode(&saved)))
        .and_then(|()| std::fs::rename(&temporary, &saved_path));
    if written.is_err() { let _ = std::fs::remove_file(&temporary); crate::log::warn("device sounds: could not keep Windows' own; left as they are"); return; }
    for value in &saved {
        let Some((_, file)) = EVENTS.iter().find(|(event, _)| *event == value.event) else { continue };
        if !write(&value.event, 1, path_value(&sounds.join(file))) { crate::log::warn(&format!("device sounds: Windows refused {}", value.event)); }
    }
    let mut guard = GUARD.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if guard.is_none() {
        if let Ok(exe) = std::env::current_exe() {
            *guard = Command::new(exe).arg(GUARD_ARG).arg(&saved_path).arg(&token).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().ok();
        }
    }
    *ACTIVE.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = Some((saved_path, token));
    crate::log::info(&format!("device sounds: Aster's in place for {} Windows event(s)", saved.len()));
}

/// Aster is closing: Windows' own sounds again.
#[cfg(windows)]
pub fn stop() {
    let Some((path, token)) = ACTIVE.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).take() else { return };
    if !restore(&path, Some(&token)) { crate::log::warn("device sounds: Windows' own could not all be put back; the guard or the next start will retry"); }
}

/// Whether Windows still has Aster's own file for this event.
#[cfg(windows)]
fn is_ours(value: &Saved) -> bool {
    let units: Vec<u16> = value.bytes.chunks_exact(2).map(|pair| u16::from_le_bytes([pair[0], pair[1]])).take_while(|unit| *unit != 0).collect();
    let path = String::from_utf16_lossy(&units).replace('/', "\\").to_lowercase();
    EVENTS.iter().any(|(event, file)| *event == value.event && path.ends_with(&format!("\\sounds\\{file}")))
}

/// Windows' own sounds back, from the file written at start; the file goes once all are back. `token`: only a
/// record this session still owns (an older record without a mark is anyone's).
#[cfg(windows)]
pub fn restore(saved_path: &Path, token: Option<&str>) -> bool {
    if saved_path.file_name().is_none_or(|name| name != SAVED) { return false; }
    let Ok(text) = std::fs::read_to_string(saved_path) else { return false };
    let owned = |text: &str| token.is_none_or(|token| owner_of(text).is_none_or(|owner| owner == token));
    if !owned(&text) { crate::log::info("device sounds: a newer Aster owns the saved sounds now; left to it"); return false; }
    let mut all = true;
    for value in decode(&text) {
        // Aster 1.3.5: changed meanwhile by the person: theirs stays.
        if read(&value.event).is_some_and(|now| !is_ours(&now)) { continue; }
        all &= write(&value.event, value.kind, value.bytes);
    }
    // Read again just before it goes: a newer session may have taken it over meanwhile.
    if all && std::fs::read_to_string(saved_path).is_ok_and(|now| owned(&now)) { let _ = std::fs::remove_file(saved_path); }
    all
}

/// The guard's whole life: wait until the Aster that started it is gone, then put Windows' sounds back.
#[cfg(windows)]
pub fn restore_on_parent_exit() {
    use std::io::Read;
    let mut sink = Vec::new();
    let _ = std::io::stdin().lock().read_to_end(&mut sink);
    let token = std::env::args().nth(3);
    if let Some(path) = std::env::args_os().nth(2).map(PathBuf::from).filter(|path| path.is_absolute()) { restore(&path, token.as_deref()); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_windows_values_exactly() {
        let saved = vec![
            Saved { event: "DeviceConnect".into(), kind: 2, bytes: vec![0x25, 0, 0x53, 0, 0, 0] },
            Saved { event: "DeviceDisconnect".into(), kind: 1, bytes: vec![0x43, 0, 0, 0] },
        ];
        assert_eq!(decode(&encode(&saved)), saved);
        assert!(decode("Other\t1\t4300\nDeviceConnect\t1\t4\n").is_empty());
    }

    #[test]
    fn the_record_names_its_owner_and_never_keeps_asters_own_path() {
        let text = format!("{OWNER}\t123-ab\n{}", encode(&[Saved { event: "DeviceConnect".into(), kind: 2, bytes: vec![65, 0, 0, 0] }]));
        assert_eq!(owner_of(&text), Some("123-ab"));
        assert_eq!(decode(&text).len(), 1, "the owner line is skipped");
        let sounds = Path::new(r"C:\Users\v\AppData\Local\Aster\Data\Sounds");
        let own: Vec<u8> = r"C:\Users\v\AppData\Local\Aster\Data\Sounds\device-connect.wav".encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect();
        assert!(points_into(&own, sounds));
        assert!(!points_into(&windows_default("DeviceConnect").unwrap().bytes, sounds));
    }

    #[test]
    fn a_sound_turned_off_is_silent() {
        assert!(is_silent(&[0, 0]));
        assert!(is_silent(&[]));
        assert!(!is_silent(&[0x43, 0, 0, 0]));
    }

    #[test]
    fn renders_short_wavs() {
        for sound in [connect_sound(), disconnect_sound()] {
            assert_eq!(&sound[..4], b"RIFF");
            assert_eq!(&sound[8..16], b"WAVEfmt ");
            let seconds = (sound.len() - 44) as f32 / 2.0 / RATE as f32;
            assert!((0.2..0.3).contains(&seconds), "{seconds}");
            let peak = sound[44..].chunks(2).map(|pair| i16::from_le_bytes([pair[0], pair[1]]).unsigned_abs()).max().unwrap();
            assert!(peak > 8_000 && peak < i16::MAX as u16, "{peak}");
        }
    }
}
