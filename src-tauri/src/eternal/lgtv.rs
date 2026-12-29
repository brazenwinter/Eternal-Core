//! Core 1.4.0: the LG TV, brought over from Core Legacy (Mark III's TvControl) and rebuilt in Rust.
//!
//! - Finding the TV: an SSDP search for LG's webOS second-screen service on the home network, sent from every IPv4
//!   adapter (2.0.0: a PC with several adapters only searched from Windows' default one). The address can also be
//!   typed, and (Vonn's yes, 20 Dec) Core reads the TV's address and MAC, and nothing else, from Core Legacy's
//!   settings (`legacy_tv`); the TV is then paired once, as for any other. Legacy's pairing file is never opened.
//!   When nothing answers and Windows Firewall would block the replies, Settings says so (spotify_network.rs).
//! - On: a Wake-on-LAN magic packet to the TV's MAC address (the TV needs "Turn on via Wi-Fi").
//! - Input, power off and "what is on screen": LG's SSAP JSON messages over a websocket, wss://<tv>:3001. The TV's
//!   certificate is self-signed, so it is pinned (its SHA-256, taken at pairing) instead of chain-checked.
//! - Pairing: the first connection shows a prompt on the TV; accepting it with the remote gives a client key. Core
//!   keeps that key in Windows' Credential Manager (vault.rs, "Core/lgtv-key"). It is never written to Core's
//!   settings or the log and never goes back to the frontend. Core Legacy's own pairing file is never read.
//! - The off rule: Core turns the TV off only while the TV shows Core's own input, so sleep never cuts off
//!   something someone else is watching. Waking leaves a TV that's already on and showing something else alone.
//!
//! The manifest below is LG's own remote-app manifest, a public data constant that every open client sends so the
//! TV grants the standard permissions (as in LGWebOSRemote, MIT, (c) 2017 Karl Lattimer, and Core Legacy).

use serde::{Deserialize, Serialize};

const KEY: &str = "lgtv-key";
const SECURE_PORT: u16 = 3001;
const SSDP: &str = "239.255.255.250:1900";
const SEARCH_TARGET: &str = "urn:lge-com:service:webos-second-screen:1";

const MANIFEST: &str = r#"{"manifestVersion":1,"appVersion":"1.1",
"signed":{"created":"20140509","appId":"com.lge.test","vendorId":"com.lge",
 "localizedAppNames":{"":"LG Remote App","ko-KR":"리모컨 앱","zxx-XX":"ЛГ Rэmotэ AПП"},
 "localizedVendorNames":{"":"LG Electronics"},
 "permissions":["TEST_SECURE","CONTROL_INPUT_TEXT","CONTROL_MOUSE_AND_KEYBOARD","READ_INSTALLED_APPS","READ_LGE_SDX","READ_NOTIFICATIONS","SEARCH","WRITE_SETTINGS","WRITE_NOTIFICATION_ALERT","CONTROL_POWER","READ_CURRENT_CHANNEL","READ_RUNNING_APPS","READ_UPDATE_INFO","UPDATE_FROM_REMOTE_APP","READ_LGE_TV_INPUT_EVENTS","READ_TV_CURRENT_TIME"],
 "serial":"2f930e2d2cfe083771f68e4fe7bb07"},
"permissions":["LAUNCH","LAUNCH_WEBAPP","APP_TO_APP","CLOSE","TEST_OPEN","TEST_PROTECTED","CONTROL_AUDIO","CONTROL_DISPLAY","CONTROL_INPUT_JOYSTICK","CONTROL_INPUT_MEDIA_RECORDING","CONTROL_INPUT_MEDIA_PLAYBACK","CONTROL_INPUT_TV","CONTROL_POWER","READ_APP_STATUS","READ_CURRENT_CHANNEL","READ_INPUT_DEVICE_LIST","READ_NETWORK_STATE","READ_RUNNING_APPS","READ_TV_CHANNEL_LIST","WRITE_NOTIFICATION_TOAST","READ_POWER_STATE","READ_COUNTRY_INFO","READ_SETTINGS","CONTROL_TV_SCREEN","CONTROL_TV_STANBY","CONTROL_FAVORITE_GROUP","CONTROL_USER_INFO","CHECK_BLUETOOTH_DEVICE","CONTROL_BLUETOOTH","CONTROL_TIMER_INFO","STB_INTERNAL_CONNECTION","CONTROL_RECORDING","READ_RECORDING_STATE","WRITE_RECORDING_LIST","READ_RECORDING_LIST","READ_RECORDING_SCHEDULE","WRITE_RECORDING_SCHEDULE","READ_STORAGE_DEVICE_LIST","READ_TV_PROGRAM_INFO","CONTROL_BOX_CHANNEL","READ_TV_ACR_AUTH_TOKEN","READ_TV_CONTENT_STATE","READ_TV_CURRENT_TIME","ADD_LAUNCHER_CHANNEL","SET_CHANNEL_SKIP","RELEASE_CHANNEL_SKIP","CONTROL_CHANNEL_BLOCK","DELETE_SELECT_CHANNEL","CONTROL_CHANNEL_GROUP","SCAN_TV_CHANNELS","CONTROL_TV_POWER","CONTROL_WOL"],
"signatures":[{"signatureVersion":1,"signature":"eyJhbGdvcml0aG0iOiJSU0EtU0hBMjU2Iiwia2V5SWQiOiJ0ZXN0LXNpZ25pbmctY2VydCIsInNpZ25hdHVyZVZlcnNpb24iOjF9.hrVRgjCwXVvE2OOSpDZ58hR+59aFNwYDyjQgKk3auukd7pcegmE2CzPCa0bJ0ZsRAcKkCTJrWo5iDzNhMBWRyaMOv5zWSrthlf7G128qvIlpMT0YNY+n/FaOHE73uLrS/g7swl3/qH/BGFG2Hu4RlL48eb3lLKqTt2xKHdCs6Cd4RMfJPYnzgvI4BNrFUKsjkcu+WD4OO2A27Pq1n50cMchmcaXadJhGrOqH5YmHdOCj5NSHzJYrsW0HPlpuAx/ECMeIZYDh6RMqaFM2DXzdKX9NmmyqzJ3o/0lkk/N97gfVRLW5hA29yeAwaCViZNCP8iC9aO0q9fQojoa7NQnAtw=="}]}"#;

/// The TV as Core's settings keep it (no secrets: the key stays in Credential Manager).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tv {
    pub address: String,
    #[serde(default)]
    pub mac: Option<String>,
    /// Core's input, "HDMI_1" to "HDMI_4".
    #[serde(default)]
    pub input: Option<String>,
    /// The SHA-256 of the TV's certificate, pinned at pairing (not a secret).
    #[serde(default)]
    pub certificate: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found { pub address: String, pub name: String }

/// What a TV action did, in one word the frontend words for the player.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// done, notPaired, unreachable, inUse, otherInput, certificateChanged, declined, timedOut, invalid, failed
    pub outcome: String,
    /// From pairing: what was learnt about the TV (none of it secret).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mac: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub input: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub certificate: Option<String>,
    /// Core 3.3.0 (R1): from a wake, who lit the TV: "core" (Core turned it on), "screen" (Core turned its screen back on),
    /// "already" (it was already on, on Core's input), "other" (with inUse: on, and showing something else).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub woke: Option<String>,
}

fn outcome(word: &str) -> Outcome { Outcome { outcome: word.to_owned(), ..Default::default() } }

/// "HDMI 2", "hdmi2", "HDMI_2", "HDMI-2" and "2" all mean HDMI_2. webOS TVs have up to four.
pub fn normalize_input(text: &str) -> Option<String> {
    let value: String = text.trim().to_ascii_uppercase().chars().filter(|c| !matches!(c, ' ' | '-' | '_')).collect();
    let value = value.strip_prefix("HDMI").unwrap_or(&value);
    (value.len() == 1 && ('1'..='4').contains(&value.chars().next()?)).then(|| format!("HDMI_{value}"))
}

/// webOS shows an HDMI input through an app whose id ends in the input number.
fn input_of_app(app: &str) -> Option<String> {
    app.trim().strip_prefix("com.webos.app.hdmi").and_then(normalize_input)
}

fn shows_input(app: Option<&str>, input: &str) -> bool {
    app.and_then(input_of_app).is_some_and(|shown| Some(shown) == normalize_input(input))
}

/// A webOS answer to an SSDP search: the sender's address, and the friendly name when the TV gives one.
fn parse_ssdp(reply: &str, sender: &str) -> Option<Found> {
    let mut lines = reply.lines();
    if !lines.next()?.to_ascii_uppercase().starts_with("HTTP/1.1 200") { return None; }
    let mut webos = false;
    let mut name = None;
    for line in lines {
        let Some((key, value)) = line.split_once(':') else { continue };
        let (key, value) = (key.trim().to_ascii_lowercase(), value.trim());
        if (key == "st" || key == "usn") && value.to_ascii_lowercase().contains("webos-second-screen") { webos = true; }
        if key == "server" && value.to_ascii_lowercase().contains("webos") { webos = true; }
        if key == "dlnadevicename.lge.com" && !value.is_empty() {
            name = Some(percent_encoding::percent_decode_str(value).decode_utf8_lossy().chars().take(80).collect());
        }
    }
    webos.then(|| Found { address: sender.to_owned(), name: name.unwrap_or_else(|| "LG TV".to_owned()) })
}

/// This PC's IPv4 addresses that can reach a home network (not loopback, not self-assigned 169.254).
fn local_ipv4() -> Vec<std::net::Ipv4Addr> {
    let networks = sysinfo::Networks::new_with_refreshed_list();
    let mut found: Vec<std::net::Ipv4Addr> = networks.list().values()
        .flat_map(|data| data.ip_networks().iter().map(|network| network.addr))
        .filter_map(|addr| match addr { std::net::IpAddr::V4(ip) => Some(ip), _ => None })
        .filter(|ip| !ip.is_loopback() && !ip.is_link_local() && !ip.is_unspecified())
        .collect();
    found.sort();
    found.dedup();
    found
}

/// Sends the search out of the adapter that owns `socket`'s address (Windows otherwise picks one adapter for
/// every multicast).
#[cfg(windows)]
fn multicast_from(socket: &std::net::UdpSocket, ip: std::net::Ipv4Addr) {
    use std::os::windows::io::AsRawSocket;
    use windows_sys::Win32::Networking::WinSock::{setsockopt, IPPROTO_IP, IP_MULTICAST_IF};
    let address = u32::from_ne_bytes(ip.octets());
    unsafe {
        setsockopt(socket.as_raw_socket() as _, IPPROTO_IP as i32, IP_MULTICAST_IF as i32,
            (&address as *const u32).cast(), std::mem::size_of::<u32>() as i32);
    }
}
#[cfg(not(windows))]
fn multicast_from(_socket: &std::net::UdpSocket, _ip: std::net::Ipv4Addr) {}

/// Looks for webOS TVs on the network for about three seconds, from every adapter at once.
pub fn discover() -> Vec<Found> {
    use std::net::{Ipv4Addr, SocketAddrV4, UdpSocket};
    use std::time::{Duration, Instant};
    let adapters = local_ipv4();
    let mut sockets: Vec<UdpSocket> = adapters.iter().filter_map(|ip| {
        let socket = UdpSocket::bind(SocketAddrV4::new(*ip, 0)).ok()?;
        multicast_from(&socket, *ip);
        Some(socket)
    }).collect();
    // No adapter could be named (or none bound): Windows' default, as 1.4.0 did.
    if sockets.is_empty() { if let Ok(socket) = UdpSocket::bind(SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, 0)) { sockets.push(socket); } }
    let request = format!("M-SEARCH * HTTP/1.1\r\nHOST: {SSDP}\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: {SEARCH_TARGET}\r\n\r\n");
    for socket in &sockets {
        let _ = socket.set_nonblocking(true);
        for _ in 0..2 { let _ = socket.send_to(request.as_bytes(), SSDP); }
    }
    let mut found: Vec<Found> = Vec::new();
    let mut buffer = [0u8; 2048];
    let end = Instant::now() + Duration::from_secs(3);
    while Instant::now() < end {
        let mut heard = false;
        for socket in &sockets {
            let Ok((length, from)) = socket.recv_from(&mut buffer) else { continue };
            heard = true;
            let text = String::from_utf8_lossy(&buffer[..length]);
            if let Some(tv) = parse_ssdp(&text, &from.ip().to_string()) {
                if !found.iter().any(|known| known.address == tv.address) { found.push(tv); }
            }
        }
        if !heard { std::thread::sleep(Duration::from_millis(40)); }
    }
    crate::log::info(&format!("[core] LG TV: search from {} adapter(s) found {}", sockets.len(), found.len()));
    found
}

/// What Core Legacy remembered about the TV: its address and MAC, nothing more (Vonn's yes, 20 Dec).
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Remembered { pub address: Option<String>, pub mac: Option<String> }

/// Reads Core Legacy's settings (%APPDATA%\GamingMode\config.json) with a reader that keeps only `tv.address` and
/// `tv.macAddress`: every other field, inside `tv` and out, is skipped as it streams past and never held. The
/// pairing key isn't in that file; Legacy's own pairing file (tv-pairing.json) is never opened.
pub fn legacy_tv() -> Remembered {
    #[derive(Deserialize)]
    struct Config { #[serde(default, alias = "Tv")] tv: Option<LegacyTv> }
    #[derive(Deserialize)]
    struct LegacyTv {
        #[serde(default, alias = "Address")] address: Option<String>,
        #[serde(default, alias = "MacAddress", rename = "macAddress")] mac: Option<String>,
    }
    let Some(path) = std::env::var_os("APPDATA").map(|root| std::path::PathBuf::from(root).join("GamingMode").join("config.json")) else { return Remembered::default() };
    let Ok(file) = std::fs::File::open(&path) else { return Remembered::default() };
    if file.metadata().map(|meta| meta.len() > 8 * 1024 * 1024).unwrap_or(true) { return Remembered::default(); }
    let Ok(config) = serde_json::from_reader::<_, Config>(std::io::BufReader::new(file)) else {
        crate::log::info("[core] LG TV: Core Legacy's settings couldn't be read");
        return Remembered::default();
    };
    let tv = config.tv.unwrap_or(LegacyTv { address: None, mac: None });
    let address = tv.address.map(|text| text.trim().to_owned()).filter(|text| valid_address(text));
    let mac = tv.mac.as_deref().and_then(parse_mac).map(|mac| format_mac(&mac));
    crate::log::info(&format!("[core] LG TV: Core Legacy remembered {}{}", if address.is_some() { "an address" } else { "no address" },
        if mac.is_some() { " and a MAC" } else { "" }));
    Remembered { address, mac }
}

/// An address Core will talk to: an IPv4 address (pairing and Wake-on-LAN need one).
pub fn valid_address(text: &str) -> bool { text.trim().parse::<std::net::Ipv4Addr>().is_ok() }

/// Windows Firewall would keep the TVs' answers out (Core has no rule and can't prompt). Settings then says so.
#[cfg(windows)]
pub fn firewall_blocks() -> bool { crate::spotify_network::needs_manual_permission() }
#[cfg(not(windows))]
pub fn firewall_blocks() -> bool { false }

/// Opens Windows' list of apps allowed through the firewall.
#[cfg(windows)]
pub fn open_firewall() -> Result<(), String> { crate::spotify_network::open_allowed_apps().map_err(|error| error.to_string()) }
#[cfg(not(windows))]
pub fn open_firewall() -> Result<(), String> { Err("Windows only".into()) }

fn parse_mac(text: &str) -> Option<[u8; 6]> {
    let hex: String = text.chars().filter(|c| c.is_ascii_hexdigit()).collect();
    if hex.len() != 12 || text.chars().any(|c| !(c.is_ascii_hexdigit() || matches!(c, ':' | '-' | '.' | ' '))) { return None; }
    let mut mac = [0u8; 6];
    for (index, byte) in mac.iter_mut().enumerate() { *byte = u8::from_str_radix(&hex[index * 2..index * 2 + 2], 16).ok()?; }
    (mac != [0; 6] && mac != [0xff; 6]).then_some(mac)
}

fn format_mac(mac: &[u8]) -> String { mac.iter().map(|byte| format!("{byte:02X}")).collect::<Vec<_>>().join(":") }

/// One round of magic packets: the usual broadcast on ports 9 and 7, and the TV's /24 directed broadcast (some
/// routers drop 255.255.255.255 on wired segments).
fn send_wake(mac: [u8; 6], address: &str) -> usize {
    use std::net::{Ipv4Addr, SocketAddrV4, UdpSocket};
    let mut packet = vec![0xffu8; 6];
    for _ in 0..16 { packet.extend_from_slice(&mac); }
    let mut targets = vec![SocketAddrV4::new(Ipv4Addr::BROADCAST, 9), SocketAddrV4::new(Ipv4Addr::BROADCAST, 7)];
    if let Ok(ip) = address.trim().parse::<Ipv4Addr>() {
        let [a, b, c, _] = ip.octets();
        targets.push(SocketAddrV4::new(Ipv4Addr::new(a, b, c, 255), 9));
    }
    let mut sent = 0;
    for target in targets {
        // A fresh socket each time, so a round after the network came back binds to it.
        let Ok(socket) = UdpSocket::bind("0.0.0.0:0") else { continue };
        if socket.set_broadcast(true).is_ok() && socket.send_to(&packet, target).is_ok() { sent += 1; }
    }
    sent
}

/// The TV's MAC address from the PC's ARP cache (asked of the network if needed), for Wake-on-LAN.
#[cfg(windows)]
fn mac_of(address: &str) -> Option<String> {
    use windows_sys::Win32::NetworkManagement::IpHelper::SendARP;
    let ip: std::net::Ipv4Addr = address.trim().parse().ok()?;
    let mut mac = [0u8; 8];
    let mut length = mac.len() as u32;
    let result = unsafe { SendARP(u32::from_ne_bytes(ip.octets()), 0, mac.as_mut_ptr().cast(), &mut length) };
    (result == 0 && length == 6).then(|| format_mac(&mac[..6])).filter(|text| parse_mac(text).is_some())
}
#[cfg(not(windows))]
fn mac_of(_address: &str) -> Option<String> { None }

fn key() -> Option<String> { super::vault::get_held(KEY) }

/// Whether Core holds a pairing key (never the key itself).
pub fn paired() -> bool { key().is_some() }

/// Forgets the pairing: the key leaves Credential Manager. The TV itself keeps its list of paired devices.
pub fn forget() -> Result<(), String> {
    super::vault::set_held(KEY, "")?;
    crate::log::info("[core] LG TV: pairing forgotten");
    Ok(())
}

#[cfg(windows)]
mod session {
    use super::*;
    use std::net::{IpAddr, SocketAddr, TcpStream};
    use std::time::{Duration, Instant};
    use tokio_tungstenite::tungstenite::{self, Message};

    pub enum Failure { Unreachable, CertificateChanged, Failed }

    pub struct Session {
        socket: tungstenite::WebSocket<native_tls::TlsStream<TcpStream>>,
        next: u32,
        pub certificate: String,
    }

    pub enum Registered { Key(String), Declined, TimedOut, Failed }

    impl Session {
        /// wss://tv:3001. With a pinned certificate, the TV must show that same one; the plain port (3000) is never
        /// used, so the key never travels unencrypted.
        pub fn connect(address: &str, pinned: Option<&str>, timeout: Duration) -> Result<Session, Failure> {
            let ip: IpAddr = address.trim().parse().map_err(|_| Failure::Failed)?;
            let tcp = TcpStream::connect_timeout(&SocketAddr::new(ip, SECURE_PORT), timeout).map_err(|_| Failure::Unreachable)?;
            // The whole timeout for the TLS and websocket handshakes; short reads after, so a wait can be cut off.
            let _ = tcp.set_read_timeout(Some(timeout));
            let _ = tcp.set_write_timeout(Some(timeout));
            let _ = tcp.set_nodelay(true);
            let connector = native_tls::TlsConnector::builder()
                .danger_accept_invalid_certs(true)
                .danger_accept_invalid_hostnames(true)
                .build().map_err(|_| Failure::Failed)?;
            let host = ip.to_string();
            let tls = connector.connect(&host, tcp).map_err(|_| Failure::Unreachable)?;
            let der = tls.peer_certificate().ok().flatten().and_then(|certificate| certificate.to_der().ok()).ok_or(Failure::Failed)?;
            let certificate: String = {
                use sha2::{Digest, Sha256};
                Sha256::digest(&der).iter().map(|byte| format!("{byte:02X}")).collect()
            };
            if pinned.is_some_and(|pin| !pin.is_empty() && !pin.eq_ignore_ascii_case(&certificate)) { return Err(Failure::CertificateChanged); }
            let url = if ip.is_ipv6() { format!("wss://[{host}]:{SECURE_PORT}") } else { format!("wss://{host}:{SECURE_PORT}") };
            let (socket, _) = tungstenite::client::client(url, tls).map_err(|_| Failure::Unreachable)?;
            let _ = socket.get_ref().get_ref().set_read_timeout(Some(Duration::from_millis(400)));
            Ok(Session { socket, next: 0, certificate })
        }

        fn id(&mut self, kind: &str) -> String { self.next += 1; format!("{kind}_{}", self.next) }

        fn send(&mut self, value: serde_json::Value) -> bool { self.socket.send(Message::text(value.to_string())).is_ok() }

        /// The next message for `id`, until the deadline.
        fn receive(&mut self, id: &str, until: Instant) -> Option<serde_json::Value> {
            while Instant::now() < until {
                match self.socket.read() {
                    Ok(Message::Text(text)) => {
                        let Ok(value) = serde_json::from_str::<serde_json::Value>(text.as_str()) else { continue };
                        if value.get("id").and_then(|v| v.as_str()) == Some(id) { return Some(value); }
                    }
                    Ok(Message::Close(_)) => return None,
                    Ok(_) => {}
                    Err(tungstenite::Error::Io(error)) if matches!(error.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {}
                    Err(_) => return None,
                }
            }
            None
        }

        /// Register with a key (or none, which shows the pairing prompt on the TV).
        pub fn register(&mut self, key: Option<&str>, wait: Duration) -> Registered {
            let id = self.id("register");
            let manifest: serde_json::Value = serde_json::from_str(MANIFEST).unwrap_or(serde_json::Value::Null);
            let mut payload = serde_json::json!({ "forcePairing": false, "pairingType": "PROMPT", "manifest": manifest });
            if let Some(key) = key { payload["client-key"] = serde_json::Value::String(key.to_owned()); }
            if !self.send(serde_json::json!({ "type": "register", "id": id, "payload": payload })) { return Registered::Failed; }
            let until = Instant::now() + wait;
            loop {
                let Some(reply) = self.receive(&id, until) else { return Registered::TimedOut };
                match reply.get("type").and_then(|v| v.as_str()) {
                    Some("registered") => {
                        return reply.pointer("/payload/client-key").and_then(|v| v.as_str()).filter(|k| !k.trim().is_empty())
                            .map(|k| Registered::Key(k.to_owned())).unwrap_or(Registered::Failed);
                    }
                    Some("error") => {
                        let text = reply.get("error").and_then(|v| v.as_str()).unwrap_or_default();
                        return if text.contains("403") { Registered::Declined } else { Registered::Failed };
                    }
                    _ => continue, // the PROMPT answer: the prompt is on the TV, wait for the remote
                }
            }
        }

        /// One request; the payload of its answer.
        pub fn request(&mut self, uri: &str, payload: Option<serde_json::Value>, wait: Duration) -> Option<serde_json::Value> {
            let id = self.id("core");
            let mut message = serde_json::json!({ "type": "request", "id": id, "uri": uri });
            if let Some(payload) = payload { message["payload"] = payload; }
            if !self.send(message) { return None; }
            let reply = self.receive(&id, Instant::now() + wait)?;
            if reply.get("type").and_then(|v| v.as_str()) == Some("error") { return None; }
            reply.get("payload").cloned()
        }

        pub fn foreground_app(&mut self, wait: Duration) -> Option<String> {
            self.request("ssap://com.webos.applicationManager/getForegroundAppInfo", None, wait)?
                .get("appId").and_then(|v| v.as_str()).map(str::to_owned)
        }

        pub fn power_state(&mut self, wait: Duration) -> Option<String> {
            self.request("ssap://com.webos.service.tvpower/power/getPowerState", None, wait)?
                .get("state").and_then(|v| v.as_str()).map(str::to_owned)
        }

        pub fn ok(&mut self, uri: &str, payload: Option<serde_json::Value>, wait: Duration) -> bool {
            self.request(uri, payload, wait).and_then(|p| p.get("returnValue").and_then(|v| v.as_bool())).unwrap_or(false)
        }
    }

    impl Drop for Session {
        fn drop(&mut self) { let _ = self.socket.close(None); let _ = self.socket.flush(); }
    }
}

/// A session with the saved key, or the outcome that stopped it.
#[cfg(windows)]
fn open(tv: &Tv, step: std::time::Duration) -> Result<session::Session, Outcome> {
    let Some(key) = key() else { return Err(outcome("notPaired")) };
    let mut session = match session::Session::connect(&tv.address, tv.certificate.as_deref(), step) {
        Ok(session) => session,
        Err(session::Failure::Unreachable) => return Err(outcome("unreachable")),
        Err(session::Failure::CertificateChanged) => {
            crate::log::warn("[core] LG TV: the TV showed another certificate than at pairing; pair it again");
            return Err(outcome("certificateChanged"));
        }
        Err(session::Failure::Failed) => return Err(outcome("failed")),
    };
    match session.register(Some(&key), step) {
        session::Registered::Key(_) => Ok(session),
        // Core 3.4.0 (code check X2): a TV still starting up answers slowly. That isn't a lost pairing: it's "no answer
        // yet" (a wake keeps trying), and "failed" for a broken answer.
        session::Registered::TimedOut => Err(outcome("unreachable")),
        session::Registered::Failed => Err(outcome("failed")),
        session::Registered::Declined => {
            crate::log::warn("[core] LG TV: the saved pairing wasn't accepted; pair the TV again from Settings");
            Err(outcome("notPaired"))
        }
    }
}

/// Pairs with the TV at `address`: the prompt shows on the TV and waits up to a minute for the remote. The key goes
/// to Credential Manager; the TV's MAC address, Core's input (the input on screen now, since the player is looking
/// at Core) and the certificate's fingerprint come back for Core's settings.
#[cfg(windows)]
pub fn pair(address: &str) -> Outcome {
    use std::time::Duration;
    if address.trim().parse::<std::net::IpAddr>().is_err() { return outcome("invalid"); }
    let mut session = match session::Session::connect(address, None, Duration::from_secs(5)) {
        Ok(session) => session,
        Err(_) => { crate::log::info("[core] LG TV: not reachable for pairing"); return outcome("unreachable"); }
    };
    match session.register(None, Duration::from_secs(60)) {
        session::Registered::Key(key) => {
            if let Err(error) = super::vault::set_held(KEY, &key) {
                crate::log::warn(&format!("[core] LG TV: paired, but the key couldn't be kept: {error}"));
                return outcome("failed");
            }
            let input = session.foreground_app(Duration::from_secs(3)).as_deref().and_then(input_of_app);
            let mac = mac_of(address);
            crate::log::info(&format!("[core] LG TV: paired (input {}, MAC {})", input.as_deref().unwrap_or("not read"),
                if mac.is_some() { "read" } else { "not read" }));
            Outcome { outcome: "done".into(), mac, input, certificate: Some(session.certificate.clone()), ..Default::default() }
        }
        session::Registered::Declined => { crate::log::info("[core] LG TV: pairing declined on the TV"); outcome("declined") }
        session::Registered::TimedOut => { crate::log::info("[core] LG TV: pairing prompt not accepted in time"); outcome("timedOut") }
        session::Registered::Failed => { crate::log::info("[core] LG TV: pairing failed"); outcome("failed") }
    }
}

/// Core 3.3.0 (his 3.2.0 tour, R1: "the TV stays off after a PC restart, sometimes after sleep"): what the TV's power state
/// means. 3.2.0 asked what the TV showed before asking whether it was on, and a C9 in standby that is still on the network
/// names its last input, so Core logged "already on Core's input" over a dark screen and never sent the wake packet. webOS
/// says "Active", "Screen Saver", "Screen Off", "Active Standby", "Suspend" or "Power Off" (and "Request …" while it changes).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Power { On, ScreenOff, Standby, Unknown }

pub fn power_of(state: Option<&str>) -> Power {
    let Some(state) = state.map(|text| text.trim().to_ascii_lowercase()).filter(|text| !text.is_empty()) else { return Power::Unknown };
    match state.as_str() {
        "active" | "screen saver" => Power::On,
        "screen off" => Power::ScreenOff,
        _ => Power::Standby,
    }
}

/// What a wake does with what the TV said. A TV that's truly on and showing something else is someone's and is left alone;
/// so is one with its screen off on another input (someone may be listening). Only "Active" on Core's input is "already on".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WakeStep { AlreadyOn, InUse, ScreenOn, Wake }

pub fn wake_step(power: Power, on_core_input: bool) -> WakeStep {
    match (power, on_core_input) {
        (Power::On, true) => WakeStep::AlreadyOn,
        (Power::On, false) | (Power::ScreenOff, false) => WakeStep::InUse,
        (Power::ScreenOff, true) => WakeStep::ScreenOn,
        // Standby names its last input, so the input says nothing; a state Core couldn't read on another input is left
        // alone as before, on Core's input the wake packet goes (it does nothing to a TV that's already on).
        (Power::Standby, _) | (Power::Unknown, true) => WakeStep::Wake,
        (Power::Unknown, false) => WakeStep::InUse,
    }
}

/// How long a wake keeps trying: 2 minutes after Core starts and after every Windows resume (the network can take that long
/// after a restart); 20 s for other asks.
pub const WAKE_AFTER_START_S: u64 = 120;
pub const WAKE_DEFAULT_S: u64 = 20;

#[cfg(windows)]
fn power_words(state: &Option<String>) -> String { state.clone().unwrap_or_else(|| "not read".into()) }

/// Core starts, the PC wakes, or a press comes after the TV went dark: the TV comes on and switches to Core's input. A TV
/// that's truly on and showing something else is someone's, and is left as it is. `seconds`: how long to keep trying.
#[cfg(windows)]
#[allow(dead_code)] // kept for other callers (R3's TV controls may wake it)
pub fn wake(tv: &Tv) -> Outcome { wake_for(tv, WAKE_DEFAULT_S) }

#[cfg(windows)]
pub fn wake_for(tv: &Tv, seconds: u64) -> Outcome {
    use std::time::{Duration, Instant};
    let input = tv.input.as_deref().and_then(normalize_input).unwrap_or_else(|| "HDMI_2".into());
    let mac = tv.mac.as_deref().and_then(parse_mac);
    let until = Instant::now() + Duration::from_secs(seconds.clamp(5, 300));
    let mut last_wake: Option<Instant> = None;
    let mut first: Option<String> = None; // the first power state read, for the log line that says who turned it on
    let mut said: Option<String> = None;
    let mut packets = 0u32;
    let mut screen_tried = false;
    let mut screen_asks = 0u32;
    let mut step = Duration::from_millis(2500);
    while Instant::now() < until {
        match open(tv, step) {
            Ok(mut session) => {
                let state = session.power_state(Duration::from_secs(2));
                let power = power_of(state.as_deref());
                let app = session.foreground_app(Duration::from_secs(2));
                let on_core = shows_input(app.as_deref(), &input);
                if said != state {
                    crate::log::info(&format!("[core:tv] power state: {} (on Core's input: {on_core})", power_words(&state)));
                    said = state.clone();
                }
                let was = first.get_or_insert_with(|| power_words(&state)).clone();
                match wake_step(power, on_core) {
                    WakeStep::AlreadyOn if packets == 0 && !screen_tried => {
                        crate::log::info("[core:tv] the TV was already on, on Core's input");
                        return Outcome { woke: Some("already".into()), ..outcome("done") };
                    }
                    WakeStep::AlreadyOn => {
                        let words = if screen_tried { "turned the TV's screen back on" } else { "turned the TV on" };
                        crate::log::info(&format!("[core:tv] Core {words} (it was {was}); on {input}"));
                        return Outcome { woke: Some(if screen_tried { "screen" } else { "core" }.into()), ..outcome("done") };
                    }
                    WakeStep::InUse if packets == 0 && !screen_tried => {
                        crate::log::info(&format!("[core:tv] the TV was already on and showing something else ({}); left as it is", power_words(&state)));
                        // "other": truly on (not a state Core couldn't read), so nobody has to bring it back any more.
                        return Outcome { woke: (power == Power::On).then(|| "other".to_owned()), ..outcome("inUse") };
                    }
                    WakeStep::InUse => {
                        // It came on after Core's packet: Core's own input now, a few tries (the TV answers before its inputs do).
                        for _ in 0..3 {
                            if session.ok("ssap://tv/switchInput", Some(serde_json::json!({ "inputId": input })), Duration::from_secs(3)) {
                                crate::log::info(&format!("[core:tv] Core turned the TV on (it was {was}) and switched it to {input}"));
                                return Outcome { woke: Some("core".into()), ..outcome("done") };
                            }
                            std::thread::sleep(Duration::from_millis(800));
                            if shows_input(session.foreground_app(Duration::from_secs(2)).as_deref(), &input) {
                                crate::log::info(&format!("[core:tv] Core turned the TV on (it was {was}); on {input}"));
                                return Outcome { woke: Some("core".into()), ..outcome("done") };
                            }
                        }
                        return outcome("failed");
                    }
                    WakeStep::ScreenOn if screen_asks < 3 => {
                        screen_tried = true;
                        screen_asks += 1;
                        let lit = session.ok("ssap://com.webos.service.tvpower/power/turnOnScreen", None, Duration::from_secs(3))
                            || session.ok("ssap://com.webos.service.tvpower/power/turnOnScreen", Some(serde_json::json!({ "standbyMode": "active" })), Duration::from_secs(3));
                        if screen_asks == 1 {
                            crate::log::info(&format!("[core:tv] the TV's screen was off on Core's input: screen-on request {}", if lit { "taken" } else { "refused" }));
                        }
                        std::thread::sleep(Duration::from_millis(900));
                        continue;
                    }
                    // Three screen-on requests and still dark: the wake packet, which lights a screen-off TV on some sets.
                    WakeStep::ScreenOn => {}
                    WakeStep::Wake => {
                        if on_core && power == Power::Unknown && packets > 0 {
                            // The state can't be read but the packets went: Core's input is up.
                            crate::log::info("[core:tv] the TV answers on Core's input after the wake packet (power state not read)");
                            return Outcome { woke: Some("core".into()), ..outcome("done") };
                        }
                        if power == Power::Standby && !on_core && packets > 0 {
                            let _ = session.ok("ssap://tv/switchInput", Some(serde_json::json!({ "inputId": input })), Duration::from_secs(2));
                        }
                    }
                }
            }
            // Core 3.4.0 (code check X2): a slow or broken answer while the TV starts up is tried again until the wake's
            // time runs out (it gave up at once before); each later try waits longer for the answer.
            Err(stop) if stop.outcome != "unreachable" && stop.outcome != "failed" => return stop,
            Err(stop) if stop.outcome == "failed" => {
                if said.as_deref() != Some("slow") {
                    crate::log::info("[core:tv] the TV answered but not properly yet (starting up?); trying again");
                    said = Some("slow".into());
                }
                step = Duration::from_millis(5000);
            }
            Err(_) => {
                step = Duration::from_millis(5000);
                if first.is_none() { first = Some("off the network".into()); }
                if said.as_deref() != Some("unreachable") {
                    crate::log::info("[core:tv] the TV doesn't answer on the network (off, or the network isn't up yet)");
                    said = Some("unreachable".into());
                }
            }
        }
        // Not truly on: the wake packet, again every 1.2 s while Core keeps trying.
        match mac {
            Some(mac) if last_wake.is_none_or(|at| at.elapsed() >= Duration::from_millis(1200)) => {
                if send_wake(mac, &tv.address) > 0 { packets += 1; }
                last_wake = Some(Instant::now());
                if packets == 1 { crate::log::info("[core:tv] sending the wake packet"); }
            }
            None if packets == 0 && last_wake.is_none() => {
                crate::log::info("[core:tv] no MAC address saved, so no wake packet; trying the input switch only");
                last_wake = Some(Instant::now());
            }
            _ => {}
        }
        std::thread::sleep(Duration::from_millis(1000));
    }
    crate::log::info(&format!("[core:tv] the TV didn't come on in {seconds} s ({} wake packet(s); is \"Turn on via Wi-Fi\" on?)", packets));
    outcome("unreachable")
}

/// Core 3.3.0 (R1): Windows says the PC woke (system.rs's resume report, not a gap between timer ticks, so a short sleep
/// counts too): Core's page wakes the TV through the same path, trying for 2 minutes.
pub fn pc_resumed<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri::Emitter;
    crate::log::info("[core:tv] Windows resumed: Core's page asks the TV to come on");
    let _ = app.emit_to("main", "core-pc-resumed", ());
}

/// Core 3.3.0 (review): whether Core can turn this TV on again (the wake packet needs its MAC address). Everything has to work
/// without the TV's remote, so Core never turns off a TV it couldn't turn on.
pub fn can_wake(tv: &Tv) -> bool { tv.mac.as_deref().and_then(parse_mac).is_some() }

/// Core puts the PC to sleep: the TV turns off, but only while it shows Core's input.
#[cfg(windows)]
pub fn sleep(tv: &Tv) -> Outcome {
    use std::time::Duration;
    if !can_wake(tv) {
        crate::log::info("[core] LG TV: left on; its network address isn't known, so Core couldn't turn it on again");
        return outcome("noWake");
    }
    let input = tv.input.as_deref().and_then(normalize_input).unwrap_or_else(|| "HDMI_2".into());
    let mut session = match open(tv, Duration::from_secs(2)) { Ok(session) => session, Err(stop) => return stop };
    let app = session.foreground_app(Duration::from_secs(2));
    if !shows_input(app.as_deref(), &input) {
        crate::log::info("[core] LG TV: left on; it isn't showing Core");
        return outcome("otherInput");
    }
    if session.ok("ssap://system/turnOff", None, Duration::from_secs(2)) {
        crate::log::info("[core] LG TV: turned off (it was showing Core)");
        outcome("done")
    } else { outcome("failed") }
}

/// Settings' "Switch to Core now": an explicit press, so it switches whatever is on screen.
#[cfg(windows)]
pub fn switch_now(tv: &Tv) -> Outcome {
    use std::time::Duration;
    let input = tv.input.as_deref().and_then(normalize_input).unwrap_or_else(|| "HDMI_2".into());
    let mut session = match open(tv, Duration::from_secs(4)) { Ok(session) => session, Err(stop) => return stop };
    if session.ok("ssap://tv/switchInput", Some(serde_json::json!({ "inputId": input })), Duration::from_secs(4)) { outcome("done") } else { outcome("failed") }
}

/// Core 3.3.0 (R3, the screens slice, eternal/screen_controls.rs): several requests on one session with the saved key, for
/// the Screens card and Jarvis. Each answer is that request's payload, or None where the TV refused or didn't answer it.
#[cfg(windows)]
pub(crate) fn ask(tv: &Tv, requests: &[(&str, Option<serde_json::Value>)]) -> Result<Vec<Option<serde_json::Value>>, Outcome> {
    use std::time::Duration;
    let mut session = open(tv, Duration::from_millis(2500))?;
    Ok(requests.iter().map(|(uri, payload)| session.request(uri, payload.clone(), Duration::from_secs(2))).collect())
}
#[cfg(not(windows))]
pub(crate) fn ask(_tv: &Tv, _requests: &[(&str, Option<serde_json::Value>)]) -> Result<Vec<Option<serde_json::Value>>, Outcome> { Err(outcome("failed")) }

#[cfg(not(windows))] pub fn pair(_address: &str) -> Outcome { outcome("failed") }
#[cfg(not(windows))] #[allow(dead_code)] pub fn wake(_tv: &Tv) -> Outcome { outcome("failed") }
#[cfg(not(windows))] pub fn wake_for(_tv: &Tv, _seconds: u64) -> Outcome { outcome("failed") }
#[cfg(not(windows))] pub fn sleep(_tv: &Tv) -> Outcome { outcome("failed") }
#[cfg(not(windows))] pub fn switch_now(_tv: &Tv) -> Outcome { outcome("failed") }

/// Settings' "Turn on now": the magic packet only.
pub fn turn_on(tv: &Tv) -> Outcome {
    match tv.mac.as_deref().and_then(parse_mac) {
        Some(mac) => { for _ in 0..3 { send_wake(mac, &tv.address); std::thread::sleep(std::time::Duration::from_millis(120)); } outcome("done") }
        None => outcome("invalid"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn inputs() {
        assert_eq!(normalize_input("HDMI 2").as_deref(), Some("HDMI_2"));
        assert_eq!(normalize_input("hdmi-4").as_deref(), Some("HDMI_4"));
        assert_eq!(normalize_input("5"), None);
        assert_eq!(input_of_app("com.webos.app.hdmi3").as_deref(), Some("HDMI_3"));
        assert!(shows_input(Some("com.webos.app.hdmi2"), "HDMI_2"));
        assert!(!shows_input(Some("netflix"), "HDMI_2"));
    }
    #[test]
    fn wake_asks_the_power_state_first() {
        // His C9 in standby still named its last input: that's a wake, not "already on".
        assert_eq!(wake_step(power_of(Some("Active Standby")), true), WakeStep::Wake);
        assert_eq!(wake_step(power_of(Some("Suspend")), true), WakeStep::Wake);
        assert_eq!(wake_step(power_of(Some("Power Off")), false), WakeStep::Wake);
        assert_eq!(wake_step(power_of(Some("Request Active Standby")), true), WakeStep::Wake);
        assert_eq!(wake_step(power_of(Some("Active")), true), WakeStep::AlreadyOn);
        assert_eq!(wake_step(power_of(Some("Screen Saver")), true), WakeStep::AlreadyOn);
        // Someone's watching something else: left alone.
        assert_eq!(wake_step(power_of(Some("Active")), false), WakeStep::InUse);
        assert_eq!(wake_step(power_of(Some("Screen Off")), false), WakeStep::InUse);
        // Dark screen on Core's input: its own screen-on request.
        assert_eq!(wake_step(power_of(Some("Screen Off")), true), WakeStep::ScreenOn);
        // Not read: the packet on Core's input (harmless if it's on), alone on another.
        assert_eq!(wake_step(power_of(None), true), WakeStep::Wake);
        assert_eq!(wake_step(power_of(Some("  ")), false), WakeStep::InUse);
    }

    #[test]
    fn a_tv_core_cant_wake_is_never_turned_off() {
        let tv = |mac: Option<&str>| Tv { address: "192.168.1.40".into(), mac: mac.map(str::to_owned), input: None, certificate: None };
        assert!(can_wake(&tv(Some("aa:bb:cc:dd:ee:ff"))));
        assert!(!can_wake(&tv(None)) && !can_wake(&tv(Some(""))) && !can_wake(&tv(Some("00:00:00:00:00:00"))));
    }

    #[test]
    fn macs() {
        assert_eq!(parse_mac("aa:bb:cc:dd:ee:ff"), Some([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]));
        assert_eq!(parse_mac("00:00:00:00:00:00"), None);
        assert_eq!(format_mac(&[1, 2, 3, 4, 5, 255]), "01:02:03:04:05:FF");
    }
    #[test]
    fn addresses() {
        assert!(valid_address("192.168.1.40"));
        assert!(!valid_address("http://192.168.1.40"));
        assert!(!valid_address("192.168.1.40:3001"));
        assert!(!valid_address(""));
    }

    #[test]
    fn ssdp() {
        let reply = "HTTP/1.1 200 OK\r\nST: urn:lge-com:service:webos-second-screen:1\r\nDLNADeviceName.lge.com: LG%20C9\r\n\r\n";
        let found = parse_ssdp(reply, "192.168.1.20").unwrap();
        assert_eq!(found.name, "LG C9");
        assert!(parse_ssdp("HTTP/1.1 200 OK\r\nST: upnp:rootdevice\r\n", "1.2.3.4").is_none());
    }
}
