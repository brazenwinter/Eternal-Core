//! Your phone as Forge's keyboard and file drop (spec, "Mods from anywhere else" and "Sources and sign-in"): Core
//! shows a QR code; the phone opens a small page Core serves on the home network, and either drops a mod's archive
//! (it arrives in that game's Installed tab and goes through the same steps) or pastes the Nexus Mods key (kept in
//! Windows' Credential Manager, never shown, logged or written anywhere else). Only addresses on the home network
//! are answered, the one-time token in the QR code is needed, and the page closes after one use or ten minutes.

use super::game::GameRef;
use super::places;
use serde::Serialize;
use std::net::{IpAddr, SocketAddr};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Phone {
    pub open: bool,
    /// mod | key
    pub kind: String,
    pub url: Option<String>,
    /// receiving | done | error | closed
    pub state: String,
    pub received: u64,
    pub file: Option<String>,
    pub job: Option<String>,
    pub error: Option<String>,
}

struct Session { token: String, kind: String, game: Option<GameRef>, generation: u64 }

static STATE: LazyLock<Mutex<Phone>> = LazyLock::new(|| Mutex::new(Phone::default()));
static SESSION: LazyLock<Mutex<Option<Session>>> = LazyLock::new(|| Mutex::new(None));
static GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

pub fn status() -> Phone { STATE.lock().map(|state| state.clone()).unwrap_or_default() }
fn set(change: impl FnOnce(&mut Phone)) { if let Ok(mut state) = STATE.lock() { change(&mut state); } }

pub fn stop() {
    if let Ok(mut session) = SESSION.lock() { *session = None; }
    GENERATION.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    set(|state| { state.open = false; state.url = None; if state.state != "done" { state.state = "closed".into(); } });
}

fn home_network(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_private() || v4.is_link_local() || v4.is_loopback(),
        IpAddr::V6(v6) => v6.is_loopback() || (v6.segments()[0] & 0xfe00) == 0xfc00 || (v6.segments()[0] & 0xffc0) == 0xfe80
            || v6.to_ipv4_mapped().is_some_and(|v4| v4.is_private() || v4.is_link_local()),
    }
}

/// This PC's address on the home network (the one its default route uses; nothing is sent).
fn local_address() -> Option<IpAddr> {
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:9").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    home_network(ip).then_some(ip)
}

/// Opens the page and answers its address (for the QR code).
pub async fn start(kind: &str, game: Option<GameRef>) -> Result<String, String> {
    if kind != "mod" && kind != "key" { return Err("Unknown".into()); }
    if kind == "mod" && game.is_none() { return Err("Which game?".into()); }
    stop();
    let ip = local_address().ok_or("This PC isn't on a home network Forge can use")?;
    let listener = tokio::net::TcpListener::bind(SocketAddr::new(IpAddr::from([0, 0, 0, 0]), 0)).await.map_err(|error| error.to_string())?;
    let port = listener.local_addr().map_err(|error| error.to_string())?.port();
    let mut random = [0u8; 16];
    getrandom::getrandom(&mut random).map_err(|_| "Couldn't make a one-time code")?;
    let token: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
    let generation = GENERATION.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    if let Ok(mut session) = SESSION.lock() { *session = Some(Session { token: token.clone(), kind: kind.into(), game, generation }); }
    let url = format!("http://{ip}:{port}/?t={token}");
    set(|state| *state = Phone { open: true, kind: kind.into(), url: Some(url.clone()), state: "waiting".into(), ..Default::default() });
    crate::log::info(&format!("[core] forge: phone page open on port {port} ({kind})"));
    tauri::async_runtime::spawn(async move {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(600);
        loop {
            if GENERATION.load(std::sync::atomic::Ordering::SeqCst) != generation { break; }
            let accepted = tokio::time::timeout_at(deadline, listener.accept()).await;
            let Ok(Ok((stream, peer))) = accepted else { break };
            if !home_network(peer.ip()) { continue; }
            let finished = tokio::time::timeout(Duration::from_secs(3600), serve(stream, generation)).await.unwrap_or(false);
            if finished { break; }
        }
        if GENERATION.load(std::sync::atomic::Ordering::SeqCst) == generation { stop(); }
    });
    Ok(url)
}

fn page(kind: &str, token: &str, game: &str) -> String {
    let body = if kind == "key" {
        format!(r#"<h1>Your Nexus Mods key</h1><p>Paste your personal API key from nexusmods.com (Site preferences › API Keys). Core keeps it in Windows' Credential Manager.</p>
<input id="k" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste the key"><button id="b">Send to Core</button><p id="s"></p>
<script>b.onclick=async()=>{{const v=k.value.trim();if(!v)return;b.disabled=true;s.textContent='Sending…';try{{const r=await fetch('/key?t={token}',{{method:'POST',body:v}});s.textContent=r.ok?'Done. You can close this page.':'Core didn\'t take it.';}}catch(e){{s.textContent='Core didn\'t answer.';}}}}</script>"#)
    } else {
        format!(r#"<h1>A mod for {game}</h1><p>Pick the mod's archive (zip or 7z, or a ROM patch). It goes to Forge on your TV.</p>
<input id="f" type="file"><button id="b">Send to Core</button><p id="s"></p>
<script>b.onclick=()=>{{const file=f.files[0];if(!file)return;b.disabled=true;const x=new XMLHttpRequest();x.open('POST','/send?t={token}&name='+encodeURIComponent(file.name));
x.upload.onprogress=e=>{{if(e.lengthComputable)s.textContent='Sending… '+Math.round(e.loaded*100/e.total)+'%';}};x.onload=()=>{{s.textContent=x.status==200?'Sent. Forge has it.':'Core didn\'t take it.';}};x.onerror=()=>{{s.textContent='Core didn\'t answer.';}};x.send(file);}}</script>"#,
            game = html_escape(game))
    };
    format!(r#"<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Core · Forge</title>
<style>body{{margin:0;padding:28px 22px;background:#000;color:#f4f4f1;font:17px/1.45 system-ui,sans-serif}}h1{{font-size:24px;margin:0 0 10px}}p{{color:rgb(244 244 241/.72)}}
input{{display:block;width:100%;box-sizing:border-box;margin:18px 0 14px;padding:14px;border-radius:12px;border:1px solid #333;background:#131315;color:#f4f4f1;font-size:16px}}
button{{width:100%;padding:15px;border:0;border-radius:12px;background:#E0314A;color:#fff;font-size:17px;font-weight:650}}button:disabled{{opacity:.5}}</style></head><body>{body}</body></html>"#)
}

fn html_escape(text: &str) -> String { text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;") }

async fn respond(stream: &mut tokio::net::TcpStream, status: &str, kind: &str, body: &[u8]) {
    let head = format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", body.len());
    let _ = stream.write_all(head.as_bytes()).await;
    let _ = stream.write_all(body).await;
    let _ = stream.flush().await;
}

fn query_value(query: &str, key: &str) -> Option<String> {
    query.split('&').find_map(|pair| { let (k, v) = pair.split_once('=')?; (k == key).then(|| percent_encoding::percent_decode_str(v).decode_utf8_lossy().into_owned()) })
}

/// Serves one request. True when the page has done its one job.
async fn serve(mut stream: tokio::net::TcpStream, generation: u64) -> bool {
    let mut head = Vec::new();
    let mut byte = [0u8; 1];
    // Core 3.4.0 (code check notes N0097, N1280): a connection that sends nothing (a phone browser's spare one) gives up
    // its turn after 10 seconds instead of holding the page.
    let started = tokio::time::Instant::now();
    while !head.ends_with(b"\r\n\r\n") {
        let left = Duration::from_secs(10).saturating_sub(started.elapsed());
        match tokio::time::timeout(left, stream.read(&mut byte)).await { Ok(Ok(1)) => head.push(byte[0]), _ => return false }
        if head.len() > 16 * 1024 { return false; }
    }
    let text = String::from_utf8_lossy(&head).into_owned();
    let mut lines = text.split("\r\n");
    let request = lines.next().unwrap_or("");
    let mut parts = request.split(' ');
    let (method, target) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let length: u64 = lines.filter_map(|line| line.split_once(':')).find(|(name, _)| name.trim().eq_ignore_ascii_case("content-length"))
        .and_then(|(_, value)| value.trim().parse().ok()).unwrap_or(0);
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let (token, kind, game) = match SESSION.lock() {
        Ok(session) => match session.as_ref().filter(|s| s.generation == generation) {
            Some(s) => (s.token.clone(), s.kind.clone(), s.game.clone()),
            None => return true,
        },
        Err(_) => return true,
    };
    if query_value(query, "t").as_deref() != Some(token.as_str()) {
        respond(&mut stream, "403 Forbidden", "text/plain", b"This page has closed. Scan the code on the TV again.").await;
        return false;
    }
    match (method, path) {
        ("GET", "/") => {
            let name = game.as_ref().map(|g| g.name.clone()).unwrap_or_default();
            respond(&mut stream, "200 OK", "text/html; charset=utf-8", page(&kind, &token, &name).as_bytes()).await;
            false
        }
        ("POST", "/key") if kind == "key" => {
            if length == 0 || length > 512 { respond(&mut stream, "400 Bad Request", "text/plain", b"That doesn't look like a key").await; return false; }
            let mut body = vec![0u8; length as usize];
            if stream.read_exact(&mut body).await.is_err() { return false; }
            let key = String::from_utf8_lossy(&body).trim().to_owned();
            body.iter_mut().for_each(|b| *b = 0);
            if key.len() < 20 || !key.chars().all(|ch| ch.is_ascii_alphanumeric() || "-_=+/".contains(ch)) {
                respond(&mut stream, "400 Bad Request", "text/plain", b"That doesn't look like a Nexus Mods key").await;
                return false;
            }
            let saved = crate::eternal::vault::set("nexus-key", &key);
            drop(key);
            match saved {
                Ok(()) => {
                    respond(&mut stream, "200 OK", "text/plain", b"Done").await;
                    crate::log::info("[core] forge: a Nexus Mods key was saved from the phone page");
                    set(|state| { state.state = "done".into(); });
                    if let Ok((premium, name)) = super::sources::nexus_validate().await {
                        let _ = super::store::change(|db| { db.nexus_premium = Some(premium); db.nexus_name = Some(name).filter(|n| !n.is_empty()); Ok(()) });
                    }
                    true
                }
                Err(error) => { respond(&mut stream, "500 Internal Server Error", "text/plain", b"Core couldn't keep it").await; set(|state| { state.state = "error".into(); state.error = Some(error); }); false }
            }
        }
        ("POST", "/send") if kind == "mod" => {
            let Some(game) = game else { return true };
            if length == 0 || length > 16 * 1024 * 1024 * 1024 { respond(&mut stream, "400 Bad Request", "text/plain", b"That file is too large").await; return false; }
            let name = query_value(query, "name").map(|n| places::safe_name(&n)).filter(|n| !n.is_empty()).unwrap_or_else(|| "mod.zip".into());
            let file_path = places::downloads().join(format!("phone-{}-{name}", places::now()));
            let _ = tokio::fs::create_dir_all(places::downloads()).await;
            // Core 3.4.0 (code check notes N0096, N1282): a file that can't be made or written (a full disk) is said on
            // the TV and the phone, and the part already written goes.
            let current = || GENERATION.load(std::sync::atomic::Ordering::SeqCst) == generation;
            let write_failed = |error: String| set(|state| { state.state = "error".into(); state.error = Some(format!("Core couldn't save the mod on this PC: {error}")); });
            let mut file = match tokio::fs::File::create(&file_path).await {
                Ok(file) => file,
                Err(error) => {
                    respond(&mut stream, "500 Internal Server Error", "text/plain", b"Core couldn't save it on the PC").await;
                    write_failed(error.to_string());
                    return false;
                }
            };
            set(|state| { state.state = "receiving".into(); state.file = Some(name.clone()); state.received = 0; });
            let mut left = length;
            let mut buffer = vec![0u8; 1 << 16];
            while left > 0 {
                // Notes N0097, N1281: the page closed on the TV (or a new code opened) stops this upload and its install.
                if !current() { drop(file); let _ = tokio::fs::remove_file(&file_path).await; return true; }
                let want = (left as usize).min(buffer.len());
                let read = match tokio::time::timeout(Duration::from_secs(60), stream.read(&mut buffer[..want])).await { Ok(Ok(n)) if n > 0 => n, _ => 0 };
                if read == 0 { drop(file); let _ = tokio::fs::remove_file(&file_path).await; set(|state| state.state = "waiting".into()); return false; }
                if let Err(error) = file.write_all(&buffer[..read]).await {
                    drop(file);
                    let _ = tokio::fs::remove_file(&file_path).await;
                    respond(&mut stream, "500 Internal Server Error", "text/plain", b"Core couldn't save it on the PC").await;
                    write_failed(error.to_string());
                    return false;
                }
                left -= read as u64;
                set(|state| state.received = length - left);
            }
            let flushed = match file.flush().await { Ok(()) => file.sync_all().await, Err(error) => Err(error) };
            drop(file);
            if let Err(error) = flushed {
                let _ = tokio::fs::remove_file(&file_path).await;
                respond(&mut stream, "500 Internal Server Error", "text/plain", b"Core couldn't save it on the PC").await;
                write_failed(error.to_string());
                return false;
            }
            if !current() { let _ = tokio::fs::remove_file(&file_path).await; return true; }
            respond(&mut stream, "200 OK", "text/plain", b"Sent").await;
            let request = super::jobs::Request { game, source: "phone".into(), id: String::new(), name: name.trim_end_matches(".zip").trim_end_matches(".7z").to_owned(),
                local: Some(file_path.to_string_lossy().into_owned()), ..Default::default() };
            match super::jobs::start(request) {
                Ok(job) => set(|state| { state.state = "done".into(); state.job = Some(job); }),
                Err(error) => set(|state| { state.state = "error".into(); state.error = Some(error); }),
            }
            true
        }
        _ => { respond(&mut stream, "404 Not Found", "text/plain", b"Not here").await; false }
    }
}
