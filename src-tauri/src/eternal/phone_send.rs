//! Core 3.2.0 (board M32Phone, "Send to your phone"): a clip or a screenshot goes straight from this PC to his phone over
//! the home Wi-Fi. Core shows a QR code; the phone's camera opens it, and the phone's browser downloads that one file from
//! a tiny page Core serves on the home network. Nothing is uploaded anywhere, no app, no account.
//!
//! How it stays small and safe:
//! - It listens only on this PC's own address on the home network (an Ethernet or Wi-Fi adapter with a private IPv4
//!   address), never on every address: a VPN's, Tailscale's (100.64.0.0/10 is not a private range, and its adapter is not
//!   Ethernet or Wi-Fi) or a public one is refused. A phone must also be on the same network as that address.
//! - The QR's address carries a random one-time token in its path (128 bits). Without it nothing answers but a short
//!   "This code has closed". There is no listing of folders: the page knows only the files he picked, by number.
//! - Only files the Media page lists may be sent (captures::known_paths): never any other file on the PC.
//! - The page closes when every file has reached the phone, after ten minutes, or when he closes the panel ("Close it and
//!   it's dead"); the port is let go at once.
//! - The log says what happened (`[core:phone]`), never the token, the address in the code, or a file's path.

use serde::Serialize;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::AppHandle;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

/// "This one file, for ten minutes" (the board).
const LIFETIME: Duration = Duration::from_secs(600);
/// "Several at once": the page lists them all, up to this many.
pub const MAX_FILES: usize = 24;
/// Phones open a few connections at once (the page, a file, the icon); more than this wait.
const MAX_CONNECTIONS: usize = 6;
const CHUNK: usize = 256 * 1024;

// ——— What the panel reads ————————————————————————————————————————————————————————————————————————————————————

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileStatus {
    pub name: String,
    pub bytes: u64,
    /// "screenshot" or "clip".
    pub kind: String,
    /// Every byte of it has reached the phone.
    pub done: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub open: bool,
    /// idle | waiting | sending | done | expired | closed | error
    pub state: String,
    /// The address the QR code holds. Only the panel reads it (to draw the code); it is never logged.
    pub url: Option<String>,
    pub files: Vec<FileStatus>,
    pub sent: u64,
    pub total: u64,
    /// Seconds left before the page closes by itself.
    pub expires_in: u64,
    /// A phone has opened the page.
    pub asked: bool,
    /// "network": no home network address on this PC; "gone": the capture isn't there any more; "start": the page
    /// couldn't open.
    pub error: Option<String>,
    /// "wifi" or "ethernet": the kind of adapter the page listens on.
    pub network: Option<String>,
}

struct Served { path: PathBuf, name: String, bytes: u64, mime: &'static str }

struct Session {
    generation: u64,
    token: String,
    files: Vec<Served>,
    coverage: Vec<Coverage>,
    started: Instant,
    /// Bytes on their way in open responses (for the progress line).
    inflight: Arc<AtomicU64>,
}

static STATE: LazyLock<Mutex<Status>> = LazyLock::new(|| Mutex::new(Status { state: "idle".into(), ..Default::default() }));
static SESSION: LazyLock<Mutex<Option<Session>>> = LazyLock::new(|| Mutex::new(None));
static GENERATION: AtomicU64 = AtomicU64::new(0);

fn log(line: &str) { crate::log::info(&format!("[core:phone] {line}")); }
fn set(change: impl FnOnce(&mut Status)) { if let Ok(mut state) = STATE.lock() { change(&mut state); } }
fn current(generation: u64) -> bool { GENERATION.load(Ordering::SeqCst) == generation }

pub fn status() -> Status {
    let mut out = STATE.lock().map(|state| state.clone()).unwrap_or_default();
    if let Ok(session) = SESSION.lock() {
        if let Some(session) = session.as_ref() {
            out.expires_in = LIFETIME.saturating_sub(session.started.elapsed()).as_secs();
            let covered: u64 = session.coverage.iter().map(Coverage::covered).sum();
            out.sent = (covered + session.inflight.load(Ordering::Relaxed)).min(out.total);
        }
    }
    out
}

/// Ends the page now (the panel closed, or a new code replaces it). Whatever is on its way stops.
pub fn stop() {
    // Under the session's lock (session, then state, the order everything here takes them in), so a page that is opening
    // at this moment either opens before and dies here, or sees the new generation and never opens.
    let had = match SESSION.lock() {
        Ok(mut session) => {
            let had = session.take().is_some();
            GENERATION.fetch_add(1, Ordering::SeqCst);
            set(|state| {
                state.open = false;
                state.url = None;
                if matches!(state.state.as_str(), "waiting" | "sending") { state.state = "closed".into(); }
            });
            had
        }
        Err(_) => { GENERATION.fetch_add(1, Ordering::SeqCst); false }
    };
    if had { log("closed: the code is dead"); }
}

/// The page reached its end by itself: every file landed ("done") or the ten minutes ran out ("expired").
fn finish(generation: u64, how: &str) {
    if !current(generation) { return; }
    if let Ok(mut session) = SESSION.lock() {
        if session.as_ref().is_some_and(|s| s.generation == generation) { *session = None; }
    }
    GENERATION.fetch_add(1, Ordering::SeqCst);
    set(|state| { state.open = false; state.url = None; state.state = how.into(); state.expires_in = 0; if how == "done" { state.sent = state.total; } });
}

// ——— Which address: this PC on the home network ——————————————————————————————————————————————————————————————

/// One IPv4 address of one network adapter, as Windows lists it.
#[derive(Clone, Debug, PartialEq)]
pub struct Nic {
    pub index: u32,
    pub address: Ipv4Addr,
    pub mask: Ipv4Addr,
    /// Windows' interface type: 6 Ethernet, 71 Wi-Fi (53 is a virtual adapter: Tailscale, WireGuard, most VPNs).
    pub kind: u32,
    pub up: bool,
    /// The adapter's description ("Intel(R) Wi-Fi 6 AX201", "TAP-Windows Adapter V9").
    pub name: String,
}

const ETHERNET: u32 = 6;
const WIFI: u32 = 71;

/// Adapters that are a VPN or tunnel even when Windows calls them Ethernet.
fn vpn_name(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    ["vpn", "tap-windows", "tap adapter", "wintun", "wireguard", "tailscale", "zerotier", "openvpn", "hamachi", "nordlynx",
        "anyconnect", "fortinet", "globalprotect", "pangp", "juniper", "sonicwall", "proton", "mullvad", "expressvpn", "surfshark"]
        .iter().any(|word| name.contains(word))
}

/// Virtual machines' own adapters: fine when they carry the PC's way out (a Hyper-V external switch), never picked
/// otherwise (WSL's and Hyper-V's internal networks can't be reached from a phone).
fn vm_name(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    ["hyper-v", "vethernet", "virtualbox", "vmware", "wsl", "docker", "loopback"].iter().any(|word| name.contains(word))
}

fn home_address(address: Ipv4Addr) -> bool {
    address.is_private() && !address.is_loopback() && !address.is_link_local() && !address.is_unspecified()
}

fn usable(nic: &Nic) -> bool {
    nic.up && (nic.kind == ETHERNET || nic.kind == WIFI) && home_address(nic.address) && !vpn_name(&nic.name)
}

/// The address to listen on: the adapter that carries this PC's way out (Windows' best interface) when it is a home
/// network one; otherwise the first Ethernet or Wi-Fi adapter with a home address that is no VPN and no virtual
/// machine's (a full-tunnel VPN carries the way out, but the phone is on the Wi-Fi). None: nothing a phone could reach.
pub fn pick(nics: &[Nic], best: Option<u32>) -> Option<Nic> {
    if let Some(found) = best.and_then(|index| nics.iter().find(|nic| nic.index == index && usable(nic))) {
        return Some(found.clone());
    }
    nics.iter().filter(|nic| usable(nic) && !vm_name(&nic.name))
        .min_by_key(|nic| (if nic.kind == ETHERNET { 0 } else { 1 }, nic.index))
        .cloned()
}

/// Whether a phone's address is on the same home network as the page (a VPN peer reaching the PC's address is not).
pub fn same_network(peer: IpAddr, nic: &Nic) -> bool {
    let peer = match peer {
        IpAddr::V4(v4) => v4,
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() { Some(v4) => v4, None => return false },
    };
    let mask = u32::from(nic.mask);
    // A mask Windows didn't give (or one wider than a home network's) counts as the usual /24.
    let mask = if mask == 0 || mask.leading_ones() < 8 || mask == u32::MAX { 0xFFFF_FF00 } else { mask };
    let (peer, own) = (u32::from(peer), u32::from(nic.address));
    home_address(Ipv4Addr::from(peer)) && peer & mask == own & mask && peer | mask != u32::MAX
}

#[cfg(windows)]
fn adapters() -> (Vec<Nic>, Option<u32>) {
    use windows_sys::Win32::NetworkManagement::IpHelper::{GetBestInterface, GetIfEntry, GetIpAddrTable, IF_OPER_STATUS_CONNECTED,
        IF_OPER_STATUS_OPERATIONAL, MIB_IFROW, MIB_IPADDRROW_XP, MIB_IPADDRTABLE};
    const DISCONNECTED: u16 = 0x0008;
    const DELETED: u16 = 0x0040;
    let mut out = Vec::new();
    let mut size = 0u32;
    unsafe { GetIpAddrTable(std::ptr::null_mut(), &mut size, 0) };
    if size >= 4 && size <= 1024 * 1024 {
        // The table holds only u32 and u16 fields: a u32 buffer keeps it aligned.
        let mut buffer = vec![0u32; (size as usize).div_ceil(4)];
        let table = buffer.as_mut_ptr().cast::<MIB_IPADDRTABLE>();
        if unsafe { GetIpAddrTable(table, &mut size, 0) } == 0 {
            let count = unsafe { (*table).dwNumEntries } as usize;
            let room = (buffer.len() * 4 - 4) / std::mem::size_of::<MIB_IPADDRROW_XP>();
            let rows = unsafe { std::slice::from_raw_parts(std::ptr::addr_of!((*table).table).cast::<MIB_IPADDRROW_XP>(), count.min(room)) };
            for row in rows {
                if row.wType & (DISCONNECTED | DELETED) != 0 { continue; }
                let mut entry = MIB_IFROW { dwIndex: row.dwIndex, ..Default::default() };
                let (kind, up, name) = if unsafe { GetIfEntry(&mut entry) } == 0 {
                    let length = (entry.dwDescrLen as usize).min(entry.bDescr.len());
                    let name = String::from_utf8_lossy(&entry.bDescr[..length]).trim_end_matches('\0').trim().to_owned();
                    (entry.dwType, entry.dwOperStatus == IF_OPER_STATUS_OPERATIONAL || entry.dwOperStatus == IF_OPER_STATUS_CONNECTED, name)
                } else { (0, false, String::new()) };
                out.push(Nic { index: row.dwIndex, address: Ipv4Addr::from(row.dwAddr.to_ne_bytes()), mask: Ipv4Addr::from(row.dwMask.to_ne_bytes()), kind, up, name });
            }
        }
    }
    // Which adapter Windows would use to reach the internet (nothing is sent).
    let mut best = 0u32;
    let best = (unsafe { GetBestInterface(u32::from_ne_bytes([1, 1, 1, 1]), &mut best) } == 0).then_some(best);
    (out, best)
}

#[cfg(not(windows))]
fn adapters() -> (Vec<Nic>, Option<u32>) {
    // Core runs on Windows; elsewhere (tests, a developer's machine) the address of the way out stands in for Wi-Fi.
    let address = std::net::UdpSocket::bind("0.0.0.0:0").ok()
        .and_then(|socket| socket.connect("192.0.2.1:9").ok().and_then(|_| socket.local_addr().ok()))
        .and_then(|address| match address.ip() { IpAddr::V4(v4) => Some(v4), IpAddr::V6(_) => None });
    match address {
        Some(address) => (vec![Nic { index: 1, address, mask: Ipv4Addr::new(255, 255, 255, 0), kind: WIFI, up: true, name: String::new() }], Some(1)),
        None => (Vec::new(), None),
    }
}

// ——— Requests ——————————————————————————————————————————————————————————————————————————————————————————————————

/// Which part of a file a request wants.
#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Part { Whole, Bytes(u64, u64), Unsatisfiable }

/// A Range header, read the way phones send it ("bytes=0-", "bytes=1000-1999", "bytes=-500"). Anything else (several
/// ranges, other units) is answered with the whole file, as HTTP allows.
pub fn part(header: Option<&str>, length: u64) -> Part {
    let Some(spec) = header.and_then(|value| value.trim().strip_prefix("bytes=")) else { return Part::Whole };
    if spec.contains(',') { return Part::Whole; }
    let Some((from, to)) = spec.split_once('-') else { return Part::Whole };
    let (from, to) = (from.trim(), to.trim());
    if length == 0 { return Part::Unsatisfiable; }
    if from.is_empty() {
        let Ok(tail) = to.parse::<u64>() else { return Part::Whole };
        if tail == 0 { return Part::Unsatisfiable; }
        return Part::Bytes(length.saturating_sub(tail), length - 1);
    }
    let Ok(start) = from.parse::<u64>() else { return Part::Whole };
    if start >= length { return Part::Unsatisfiable; }
    let end = if to.is_empty() { length - 1 } else { match to.parse::<u64>() { Ok(end) if end >= start => end.min(length - 1), _ => return Part::Whole } };
    Part::Bytes(start, end)
}

/// What a path asks for. Only `/<token>/` (the file, or the list of several) and `/<token>/<number>` answer.
#[derive(Debug, PartialEq)]
pub enum Route { Page, File(usize), Closed }

pub fn route(path: &str, token: &str, files: usize) -> Route {
    let path = path.split(['?', '#']).next().unwrap_or("");
    let mut parts = path.trim_start_matches('/').splitn(3, '/');
    let given = parts.next().unwrap_or("");
    if token.is_empty() || !same_token(given, token) { return Route::Closed; }
    match (parts.next().unwrap_or(""), parts.next()) {
        ("", None) => if files == 1 { Route::File(0) } else { Route::Page },
        (number, None | Some("")) => match number.parse::<usize>() { Ok(index) if index < files => Route::File(index), _ => Route::Closed },
        _ => Route::Closed,
    }
}

/// Compares the token without stopping at the first different letter.
fn same_token(given: &str, token: &str) -> bool {
    let (a, b) = (given.as_bytes(), token.as_bytes());
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// The parts of a request's head Core needs: method, path and the Range header.
pub fn request(head: &str) -> Option<(String, String, Option<String>)> {
    let mut lines = head.split("\r\n");
    let mut first = lines.next()?.split(' ');
    let (method, target) = (first.next()?.to_owned(), first.next()?.to_owned());
    let range = lines.filter_map(|line| line.split_once(':')).find(|(name, _)| name.trim().eq_ignore_ascii_case("range")).map(|(_, value)| value.trim().to_owned());
    Some((method, target, range))
}

/// The bytes of one file that have reached the phone, as ranges (a phone may fetch it in parts, or twice).
#[derive(Default, Debug, Clone)]
pub struct Coverage { length: u64, spans: Vec<(u64, u64)> }

impl Coverage {
    pub fn new(length: u64) -> Self { Coverage { length, spans: Vec::new() } }
    /// Bytes `start..end` (end exclusive) arrived.
    pub fn add(&mut self, start: u64, end: u64) {
        if end <= start { return; }
        self.spans.push((start, end.min(self.length)));
        self.spans.sort_unstable();
        let mut merged: Vec<(u64, u64)> = Vec::new();
        for (a, b) in self.spans.drain(..) {
            match merged.last_mut() { Some(last) if a <= last.1 => last.1 = last.1.max(b), _ => merged.push((a, b)) }
        }
        self.spans = merged;
    }
    pub fn covered(&self) -> u64 { self.spans.iter().map(|(a, b)| b - a).sum() }
    pub fn full(&self) -> bool { self.length == 0 || self.spans.first().is_some_and(|&(a, b)| a == 0 && b >= self.length) }
}

fn mime(name: &str) -> &'static str {
    match name.rsplit('.').next().map(str::to_ascii_lowercase).as_deref() {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mkv") => "video/x-matroska",
        _ => "application/octet-stream",
    }
}

fn kind_of(name: &str) -> &'static str { if mime(name).starts_with("video/") { "clip" } else { "screenshot" } }

/// `attachment; filename="…"; filename*=UTF-8''…`: the phone saves it under its own name.
pub fn disposition(name: &str) -> String {
    let plain: String = name.chars().map(|ch| if (ch.is_ascii_graphic() && ch != '"' && ch != '\\' && ch != '%') || ch == ' ' { ch } else { '_' }).collect();
    let encoded = percent_encoding::utf8_percent_encode(name, percent_encoding::NON_ALPHANUMERIC).to_string();
    format!("attachment; filename=\"{plain}\"; filename*=UTF-8''{encoded}")
}

fn html_escape(text: &str) -> String { text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;") }

fn size_text(bytes: u64) -> String {
    if bytes >= 1_000_000_000 { format!("{:.1} GB", bytes as f64 / 1e9) }
    else if bytes >= 1_000_000 { format!("{} MB", (bytes as f64 / 1e6).round() as u64) }
    else { format!("{} KB", ((bytes as f64 / 1e3).round() as u64).max(1)) }
}

/// "Several at once? The page lists them all." Black, like Core; one Save button for each.
pub fn page(token: &str, files: &[(String, u64)]) -> String {
    let rows: String = files.iter().enumerate().map(|(index, (name, bytes))| format!(
        r#"<a class="row" href="/{token}/{index}"><span class="n">{}</span><span class="s">{}</span><span class="b">Save</span></a>"#,
        html_escape(name), size_text(*bytes))).collect();
    format!(r#"<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>From Core</title>
<style>body{{margin:0;padding:28px 18px 40px;background:#000;color:#f4f4f1;font:17px/1.4 system-ui,sans-serif}}h1{{font-size:24px;margin:0 0 6px}}p{{margin:0 0 20px;color:rgb(244 244 241/.66)}}
.row{{display:grid;grid-template-columns:1fr auto;grid-template-areas:"n b" "s b";gap:2px 14px;align-items:center;padding:14px 16px;margin:0 0 10px;border-radius:14px;box-shadow:inset 0 0 0 1px rgb(244 244 241/.16);color:inherit;text-decoration:none}}
.n{{grid-area:n;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}}.s{{grid-area:s;font-size:14px;color:rgb(244 244 241/.6)}}.b{{grid-area:b;padding:10px 16px;border-radius:10px;background:#E0314A;color:#fff;font-weight:650}}</style></head>
<body><h1>From Core</h1><p>Save each one. This page closes once they're all on your phone, or in ten minutes.</p>{rows}</body></html>"#)
}

async fn reply(stream: &mut tokio::net::TcpStream, status: &str, kind: &str, body: &[u8], head_only: bool) {
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n", body.len());
    let _ = stream.write_all(head.as_bytes()).await;
    if !head_only { let _ = stream.write_all(body).await; }
    let _ = stream.flush().await;
}

// ——— Opening the page ————————————————————————————————————————————————————————————————————————————————————————

/// Opens the page for these captures (any earlier code dies) and answers what the panel draws: the code's address, or
/// why there is none.
pub async fn start(app: AppHandle, paths: Vec<String>) -> Status {
    stop();
    // If the panel closes (or a newer pick starts) while this one is still reading Media and the adapters, the
    // generation moves on and this page must not open: a code nobody can see would stay live for ten minutes.
    let asked_at = GENERATION.load(Ordering::SeqCst);
    let count = paths.len();
    let paths: Vec<String> = paths.into_iter().take(MAX_FILES).collect();
    let app_for_list = app.clone();
    let known = tauri::async_runtime::spawn_blocking(move || super::captures::known_paths(&app_for_list, &paths)).await.unwrap_or_default();
    let failed = |error: &str, files: Vec<FileStatus>| {
        let status = Status { state: "error".into(), error: Some(error.into()), files, ..Default::default() };
        set(|state| *state = status.clone());
        status
    };
    let mut files = Vec::new();
    for path in known {
        let Ok(meta) = std::fs::metadata(&path) else { continue };
        if !meta.is_file() { continue; }
        let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "capture".into());
        files.push(Served { mime: mime(&name), name, bytes: meta.len(), path });
    }
    if files.is_empty() {
        log(&format!("nothing to send: {count} capture(s) asked for, none listed in Media now"));
        return failed("gone", Vec::new());
    }
    let listing: Vec<FileStatus> = files.iter().map(|file| FileStatus { name: file.name.clone(), bytes: file.bytes, kind: kind_of(&file.name).into(), done: false }).collect();
    let (nics, best) = tauri::async_runtime::spawn_blocking(adapters).await.unwrap_or_default();
    let Some(nic) = pick(&nics, best) else {
        let seen: Vec<String> = nics.iter().map(|nic| format!("type {} {}{}", nic.kind, if nic.up { "up" } else { "down" },
            if home_address(nic.address) { ", home address" } else { "" })).collect();
        log(&format!("no home network address to listen on ({} adapter address(es): {})", nics.len(), seen.join("; ")));
        return failed("network", listing);
    };
    let listener = match tokio::net::TcpListener::bind(SocketAddr::new(IpAddr::V4(nic.address), 0)).await {
        Ok(listener) => listener,
        Err(error) => { log(&format!("the page couldn't open: {error}")); return failed("start", listing); }
    };
    let port = match listener.local_addr() { Ok(address) => address.port(), Err(_) => return failed("start", listing) };
    let mut random = [0u8; 16];
    if getrandom::getrandom(&mut random).is_err() { log("no randomness for a one-time code"); return failed("start", listing); }
    let token: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
    let generation = asked_at + 1;
    let total: u64 = files.iter().map(|file| file.bytes).sum();
    let network = if nic.kind == ETHERNET { "ethernet" } else { "wifi" };
    let url = format!("http://{}:{port}/{token}/", nic.address);
    let coverage = files.iter().map(|file| Coverage::new(file.bytes)).collect();
    let status = Status { open: true, state: "waiting".into(), url: Some(url), files: listing, total, expires_in: LIFETIME.as_secs(), network: Some(network.into()), ..Default::default() };
    let opened = match SESSION.lock() {
        Ok(mut session) => {
            if GENERATION.compare_exchange(asked_at, generation, Ordering::SeqCst, Ordering::SeqCst).is_ok() {
                *session = Some(Session { generation, token, files, coverage, started: Instant::now(), inflight: Arc::new(AtomicU64::new(0)) });
                set(|state| *state = status.clone());
                true
            } else { false }
        }
        Err(_) => false,
    };
    if !opened {
        log("closed before the page opened: no code");
        drop(listener);
        return Status { state: "closed".into(), ..Default::default() };
    }
    log(&format!("open for {} file(s), {} in all, on the {network} adapter (port {port}); closes in {} minutes",
        status.files.len(), size_text(total), LIFETIME.as_secs() / 60));
    tauri::async_runtime::spawn(serve(listener, nic, generation));
    status
}

async fn serve(listener: tokio::net::TcpListener, nic: Nic, generation: u64) {
    let deadline = Instant::now() + LIFETIME;
    let slots = Arc::new(tokio::sync::Semaphore::new(MAX_CONNECTIONS));
    let mut refused = 0u32;
    loop {
        if !current(generation) { break; }
        if Instant::now() >= deadline {
            log("ten minutes passed: the code has run out");
            finish(generation, "expired");
            break;
        }
        // Short waits, so a closed panel or a finished send lets the port go at once.
        let Ok(accepted) = tokio::time::timeout(Duration::from_millis(400), listener.accept()).await else { continue };
        let Ok((stream, peer)) = accepted else { continue };
        if !same_network(peer.ip(), &nic) {
            refused += 1;
            if refused <= 3 { log("refused a connection from outside the home network"); }
            continue;
        }
        // A short wait for a free slot too, so the ten minutes and a close are still seen while phones hold every slot.
        let Ok(Ok(permit)) = tokio::time::timeout(Duration::from_millis(400), slots.clone().acquire_owned()).await else { continue };
        tauri::async_runtime::spawn(async move {
            let _permit = permit;
            let _ = tokio::time::timeout(Duration::from_secs(3600), answer(stream, generation)).await;
        });
    }
    drop(listener);
}

/// One request from the phone.
async fn answer(mut stream: tokio::net::TcpStream, generation: u64) {
    let mut head = Vec::new();
    let mut byte = [0u8; 1];
    let read = tokio::time::timeout(Duration::from_secs(10), async {
        while !head.ends_with(b"\r\n\r\n") {
            match stream.read(&mut byte).await { Ok(1) => head.push(byte[0]), _ => return false }
            if head.len() > 8 * 1024 { return false; }
        }
        true
    }).await;
    if !matches!(read, Ok(true)) { return; }
    let text = String::from_utf8_lossy(&head).into_owned();
    let Some((method, target, range)) = request(&text) else { return };
    let head_only = method == "HEAD";
    if method != "GET" && !head_only { reply(&mut stream, "405 Method Not Allowed", "text/plain", b"", false).await; return; }
    let (token, names) = match SESSION.lock() {
        Ok(session) => match session.as_ref().filter(|s| s.generation == generation) {
            Some(s) => (s.token.clone(), s.files.iter().map(|file| (file.name.clone(), file.bytes)).collect::<Vec<_>>()),
            None => (String::new(), Vec::new()),
        },
        Err(_) => return,
    };
    match route(&target, &token, names.len()) {
        Route::Closed => reply(&mut stream, "404 Not Found", "text/plain; charset=utf-8", "This code has closed. Make a new one on the TV.".as_bytes(), head_only).await,
        Route::Page => {
            mark_asked(generation, "the page of several");
            reply(&mut stream, "200 OK", "text/html; charset=utf-8", page(&token, &names).as_bytes(), head_only).await;
        }
        Route::File(index) => send_file(stream, generation, index, range.as_deref(), head_only).await,
    }
}

fn mark_asked(generation: u64, what: &str) {
    let first = STATE.lock().map(|mut state| {
        if !current(generation) || state.asked { return false; }
        state.asked = true;
        true
    }).unwrap_or(false);
    if first { log(&format!("a phone on the home network opened {what}")); }
}

async fn send_file(mut stream: tokio::net::TcpStream, generation: u64, index: usize, range: Option<&str>, head_only: bool) {
    let (path, name, mime, inflight) = match SESSION.lock() {
        Ok(session) => match session.as_ref().filter(|s| s.generation == generation).and_then(|s| s.files.get(index).map(|f| (f, s.inflight.clone()))) {
            Some((file, inflight)) => (file.path.clone(), file.name.clone(), file.mime, inflight),
            None => return,
        },
        Err(_) => return,
    };
    let Ok(mut file) = tokio::fs::File::open(&path).await else {
        log(&format!("file {} couldn't be read any more", index + 1));
        reply(&mut stream, "410 Gone", "text/plain; charset=utf-8", "That capture isn't on the PC any more.".as_bytes(), head_only).await;
        return;
    };
    let length = file.metadata().await.map(|meta| meta.len()).unwrap_or(0);
    let wanted = part(range, length);
    let (start, end, status) = match wanted {
        Part::Whole => (0, length, "200 OK"),
        Part::Bytes(a, b) => (a, b + 1, "206 Partial Content"),
        Part::Unsatisfiable => {
            let head = format!("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{length}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            let _ = stream.write_all(head.as_bytes()).await;
            return;
        }
    };
    let mut head = format!("HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nContent-Disposition: {}\r\nAccept-Ranges: bytes\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n",
        end - start, disposition(&name));
    if matches!(wanted, Part::Bytes(..)) { head.push_str(&format!("Content-Range: bytes {start}-{}/{length}\r\n", end.saturating_sub(1))); }
    head.push_str("\r\n");
    if stream.write_all(head.as_bytes()).await.is_err() || head_only { return; }
    mark_asked(generation, if matches!(wanted, Part::Whole) { "the file" } else { "part of the file" });
    set(|state| if current(generation) && state.state == "waiting" { state.state = "sending".into(); });
    if start > 0 && file.seek(std::io::SeekFrom::Start(start)).await.is_err() { return; }
    let began = Instant::now();
    let mut buffer = vec![0u8; CHUNK];
    let mut at = start;
    let mut ok = true;
    while at < end {
        if !current(generation) { ok = false; break; }
        let want = ((end - at) as usize).min(CHUNK);
        let got = match file.read(&mut buffer[..want]).await { Ok(n) if n > 0 => n, _ => { ok = false; break } };
        if !matches!(tokio::time::timeout(Duration::from_secs(30), stream.write_all(&buffer[..got])).await, Ok(Ok(()))) { ok = false; break; }
        at += got as u64;
        inflight.fetch_add(got as u64, Ordering::Relaxed);
    }
    let _ = stream.flush().await;
    inflight.fetch_sub(at - start, Ordering::Relaxed);
    if !ok {
        if current(generation) { log(&format!("file {} stopped at {} of {} (the phone let go)", index + 1, size_text(at - start), size_text(end - start))); }
        return;
    }
    let all_done = match SESSION.lock() {
        Ok(mut session) => match session.as_mut().filter(|s| s.generation == generation) {
            Some(s) => {
                if let Some(coverage) = s.coverage.get_mut(index) { coverage.add(start, end); }
                let done: Vec<bool> = s.coverage.iter().map(Coverage::full).collect();
                set(|state| for (file, done) in state.files.iter_mut().zip(&done) { file.done = *done; });
                done.iter().all(|done| *done)
            }
            None => false,
        },
        Err(_) => false,
    };
    log(&format!("file {} sent: {} in {} ms", index + 1, size_text(end - start), began.elapsed().as_millis()));
    if all_done {
        log("everything is on the phone: the code is dead");
        finish(generation, "done");
    }
}

// ——— Commands ————————————————————————————————————————————————————————————————————————————————————————————————

/// Opens the page for the captures he picked (Media's paths). Async: it lists Media's captures and reads the adapters.
#[tauri::command]
pub async fn phone_send_start(app: AppHandle, paths: Vec<String>) -> Status { start(app, paths).await }

#[tauri::command]
pub async fn phone_send_status() -> Status { status() }

#[tauri::command]
pub async fn phone_send_stop() { stop() }

#[cfg(test)]
mod tests {
    use super::*;

    fn nic(index: u32, address: [u8; 4], kind: u32, name: &str) -> Nic {
        Nic { index, address: Ipv4Addr::from(address), mask: Ipv4Addr::new(255, 255, 255, 0), kind, up: true, name: name.into() }
    }

    #[test]
    fn listens_on_the_home_network_only() {
        let wifi = nic(12, [192, 168, 1, 40], WIFI, "Intel(R) Wi-Fi 6 AX201");
        let tailscale = nic(30, [100, 101, 7, 3], 53, "Tailscale Tunnel");
        let vpn = nic(31, [10, 8, 0, 2], ETHERNET, "TAP-Windows Adapter V9");
        let wsl = nic(40, [172, 25, 128, 1], ETHERNET, "Hyper-V Virtual Ethernet Adapter #2");
        // The way out is the Wi-Fi.
        assert_eq!(pick(&[tailscale.clone(), wifi.clone()], Some(12)), Some(wifi.clone()));
        // A full-tunnel VPN carries the way out: the Wi-Fi is still the one the phone can reach.
        assert_eq!(pick(&[vpn.clone(), wifi.clone(), wsl.clone()], Some(31)), Some(wifi.clone()));
        // Tailscale alone, or a public address: nothing.
        assert_eq!(pick(&[tailscale.clone()], Some(30)), None);
        assert_eq!(pick(&[nic(5, [84, 12, 9, 1], ETHERNET, "Realtek PCIe GbE")], Some(5)), None);
        // WSL's network is never picked by itself; a Hyper-V external switch that carries the way out is.
        assert_eq!(pick(&[wsl.clone()], None), None);
        let external = nic(41, [192, 168, 1, 41], ETHERNET, "Hyper-V Virtual Ethernet Adapter");
        assert_eq!(pick(&[external.clone()], Some(41)), Some(external));
        // An adapter that's down doesn't count.
        let down = Nic { up: false, ..wifi.clone() };
        assert_eq!(pick(&[down], Some(12)), None);
    }

    #[test]
    fn only_phones_on_the_same_network_are_answered() {
        let wifi = nic(12, [192, 168, 1, 40], WIFI, "Wi-Fi");
        assert!(same_network("192.168.1.77".parse().unwrap(), &wifi));
        assert!(same_network("::ffff:192.168.1.77".parse().unwrap(), &wifi));
        assert!(!same_network("192.168.2.77".parse().unwrap(), &wifi));
        assert!(!same_network("100.101.7.9".parse().unwrap(), &wifi));
        assert!(!same_network("8.8.8.8".parse().unwrap(), &wifi));
        assert!(!same_network("fe80::1".parse().unwrap(), &wifi));
        assert!(!same_network("192.168.1.255".parse().unwrap(), &wifi));
        let wide = Nic { mask: Ipv4Addr::new(255, 255, 0, 0), ..nic(3, [10, 0, 4, 2], ETHERNET, "Ethernet") };
        assert!(same_network("10.0.9.9".parse().unwrap(), &wide));
        assert!(!same_network("10.1.9.9".parse().unwrap(), &wide));
    }

    #[test]
    fn the_token_opens_only_what_he_picked() {
        let token = "0123456789abcdef0123456789abcdef";
        assert_eq!(route(&format!("/{token}/"), token, 1), Route::File(0));
        assert_eq!(route(&format!("/{token}"), token, 1), Route::File(0));
        assert_eq!(route(&format!("/{token}/"), token, 3), Route::Page);
        assert_eq!(route(&format!("/{token}/2"), token, 3), Route::File(2));
        assert_eq!(route(&format!("/{token}/3"), token, 3), Route::Closed);
        assert_eq!(route(&format!("/{token}/../../Windows"), token, 3), Route::Closed);
        assert_eq!(route(&format!("/{token}/0/x"), token, 3), Route::Closed);
        assert_eq!(route("/", token, 1), Route::Closed);
        assert_eq!(route("/favicon.ico", token, 1), Route::Closed);
        assert_eq!(route("/0123456789abcdef0123456789abcdee/", token, 1), Route::Closed);
        assert_eq!(route(&format!("/{token}/?x=1"), token, 1), Route::File(0));
        assert_eq!(route(&format!("/{token}/"), "", 1), Route::Closed);
    }

    #[test]
    fn ranges_as_phones_send_them() {
        assert_eq!(part(None, 100), Part::Whole);
        assert_eq!(part(Some("bytes=0-"), 100), Part::Bytes(0, 99));
        assert_eq!(part(Some("bytes=0-1"), 100), Part::Bytes(0, 1));
        assert_eq!(part(Some("bytes=50-500"), 100), Part::Bytes(50, 99));
        assert_eq!(part(Some("bytes=-10"), 100), Part::Bytes(90, 99));
        assert_eq!(part(Some("bytes=100-"), 100), Part::Unsatisfiable);
        assert_eq!(part(Some("bytes=0-1,5-6"), 100), Part::Whole);
        assert_eq!(part(Some("items=0-1"), 100), Part::Whole);
    }

    #[test]
    fn done_only_when_every_byte_arrived() {
        let mut coverage = Coverage::new(100);
        coverage.add(0, 2); // iOS asks for two bytes first
        assert!(!coverage.full());
        coverage.add(50, 100);
        assert!(!coverage.full());
        assert_eq!(coverage.covered(), 52);
        coverage.add(0, 60);
        assert!(coverage.full());
        assert!(Coverage::new(0).full());
    }

    #[test]
    fn requests_and_names() {
        let (method, target, range) = request("GET /abc/ HTTP/1.1\r\nHost: x\r\nRange: bytes=0-1\r\n\r\n").unwrap();
        assert_eq!((method.as_str(), target.as_str(), range.as_deref()), ("GET", "/abc/", Some("bytes=0-1")));
        assert!(disposition("Ember Reach 2026-12-20.mp4").starts_with("attachment; filename=\"Ember Reach 2026-12-20.mp4\""));
        assert!(disposition("Pokémon \"x\".png").contains("filename=\"Pok_mon _x_.png\""));
        assert_eq!(mime("a.MP4"), "video/mp4");
        assert_eq!(kind_of("a.png"), "screenshot");
        let html = page("tok", &[("<b>.png".into(), 2_000_000)]);
        assert!(html.contains("&lt;b&gt;.png") && html.contains("href=\"/tok/0\"") && html.contains("2 MB"));
    }
}
