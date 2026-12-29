use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use sysinfo::{DiskRefreshKind, Disks, Networks, ProcessRefreshKind, ProcessesToUpdate, System};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    cpu: Option<f32>,
    gpu: Option<f64>,
    /// Degrees Celsius; absent when the card or its driver has no sensor.
    gpu_temperature: Option<f32>,
    gpu_memory: Option<u64>,
    gpu_memory_total: Option<u64>,
    memory: u64,
    memory_total: u64,
    download: Option<f64>,
    upload: Option<f64>,
    disk_read: Option<f64>,
    disk_write: Option<f64>,
    process_count: usize,
    processes: Vec<ProcessRow>,
    disks: Vec<DiskSample>,
}

#[derive(Clone, Serialize)]
struct DiskSample { name: String, read: Option<f64>, write: Option<f64> }

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProcessRow {
    pid: u32,
    name: String,
    cpu: Option<f32>,
    memory: u64,
    started_at: u64,
    can_end: bool,
}

struct Monitor {
    system: System,
    network: Networks,
    counters: Option<performance::Counters>,
    disks: Option<Disks>,
    last: Option<(Instant, Snapshot)>,
}

impl Monitor {
    fn new() -> Self {
        Self {
            system: System::new(),
            network: Networks::new_with_refreshed_list(),
            counters: performance::Counters::open(),
            disks: None,
            last: None,
        }
    }

    fn sample(&mut self) -> Snapshot {
        let now = Instant::now();
        let elapsed = self.last.as_ref().map(|(old, _)| now.saturating_duration_since(*old));
        if elapsed.is_some_and(|age| age > Duration::from_secs(15)) {
            *self = Self::new();
            return self.sample();
        }
        if let Some((_, previous)) = self.last.as_ref().filter(|_| elapsed.is_some_and(|age| age < Duration::from_millis(600))) {
            return previous.clone();
        }

        self.system.refresh_cpu_usage();
        self.system.refresh_memory();
        self.network.refresh(true);
        let measured = elapsed.is_some();

        let rate = elapsed.map(|time| time.as_secs_f64()).filter(|time| *time > 0.0);
        let byte_rate = |upload: bool| rate.map(|seconds| self.network.iter()
            .map(|(_, device)| if upload { device.transmitted() } else { device.received() })
            .fold(0u64, u64::saturating_add) as f64 / seconds);
        let (gpu, disk_read, disk_write) = self.counters.as_mut().map(performance::Counters::sample).unwrap_or_default();
        let (fallback_read, fallback_write) = if disk_read.is_none() || disk_write.is_none() {
            let refresh = DiskRefreshKind::nothing().with_io_usage();
            let existing = self.disks.is_some();
            let disks = self.disks.get_or_insert_with(|| Disks::new_with_refreshed_list_specifics(refresh));
            if existing {
                disks.refresh_specifics(true, refresh);
                let mut io = disks.iter().map(|disk| disk.usage())
                    .filter(|entry| entry.total_read_bytes > 0 || entry.total_written_bytes > 0)
                    .peekable();
                if io.peek().is_some() {
                    let (read, written) = io.fold((0u64, 0u64), |(read, written), entry|
                        (read.saturating_add(entry.read_bytes), written.saturating_add(entry.written_bytes)));
                    (rate.map(|seconds| read as f64 / seconds), rate.map(|seconds| written as f64 / seconds))
                } else { (None, None) }
            } else { (None, None) }
        } else {
            self.disks = None;
            (None, None)
        };
        #[cfg(windows)]
        let card = crate::gpu_sensors::main_card(|luid| self.counters.as_ref()?.gpu_memory(luid));
        #[cfg(windows)]
        let (gpu_temperature, gpu_memory_total) = (card.as_ref().and_then(|card| card.temperature), card.as_ref().map(|card| card.memory_total));
        #[cfg(windows)]
        let gpu_memory = card.as_ref().and_then(|card| Some(card.memory_used?.min(card.memory_total)));
        #[cfg(not(windows))]
        let (gpu_temperature, gpu_memory, gpu_memory_total) = (None, None, None);
        let snapshot = Snapshot {
            cpu: measured.then(|| self.system.global_cpu_usage().clamp(0.0, 100.0)),
            gpu,
            gpu_temperature,
            gpu_memory,
            gpu_memory_total,
            memory: self.system.used_memory(),
            memory_total: self.system.total_memory(),
            download: byte_rate(false),
            upload: byte_rate(true),
            disk_read: disk_read.or(fallback_read),
            disk_write: disk_write.or(fallback_write),
            process_count: 0,
            processes: Vec::new(),
            disks: self.counters.as_ref().map(performance::Counters::disk_instances).unwrap_or_default(),
        };
        self.last = Some((now, snapshot.clone()));
        snapshot
    }
}

/// The memory of the graphics card, asked now and then while a game is played: nothing else is measured.
#[cfg(windows)]
pub(crate) struct VideoMemory(performance::Counters);
#[cfg(windows)]
impl VideoMemory {
    pub(crate) fn open() -> Option<Self> { performance::Counters::open_memory().map(Self) }
    /// In use by every program together, and how much there is. In bytes.
    pub(crate) fn read(&mut self) -> Option<(u64, u64)> {
        self.0.sample();
        let card = crate::gpu_sensors::main_card(|luid| self.0.gpu_memory(luid))?;
        Some((card.memory_used?, card.memory_total))
    }
    /// Of the card in use now, in degrees Celsius.
    pub(crate) fn temperature(&mut self) -> Option<f32> {
        self.0.sample();
        crate::gpu_sensors::main_card(|luid| self.0.gpu_memory(luid))?.temperature
    }
}

/// How busy the PC is, for the performance overlay. Memory in bytes: used, and how much there is.
#[derive(Clone, Default)]
pub(crate) struct Load {
    pub(crate) cpu: Option<f32>, pub(crate) gpu: Option<f32>,
    pub(crate) memory: Option<(u64, u64)>, pub(crate) video: Option<(u64, u64)>,
}
#[cfg(windows)]
pub(crate) struct LoadMeter { system: System, counters: Option<performance::Counters>, measured: bool }
#[cfg(windows)]
impl LoadMeter {
    pub(crate) fn new() -> Self { Self { system: System::new(), counters: performance::Counters::open_card(), measured: false } }
    /// Not more than about once a second: both loads are what happened since the last time.
    pub(crate) fn read(&mut self) -> Load {
        self.system.refresh_cpu_usage();
        self.system.refresh_memory();
        let gpu = self.counters.as_mut().and_then(|counters| counters.sample().0);
        let card = crate::gpu_sensors::main_card(|luid| self.counters.as_ref()?.gpu_memory(luid));
        let first = !std::mem::replace(&mut self.measured, true);
        Load {
            cpu: (!first).then(|| self.system.global_cpu_usage().clamp(0.0, 100.0)),
            gpu: gpu.map(|gpu| gpu.clamp(0.0, 100.0) as f32),
            memory: Some((self.system.used_memory(), self.system.total_memory())).filter(|(_, total)| *total > 0),
            video: card.and_then(|card| Some((card.memory_used?.min(card.memory_total), card.memory_total))),
        }
    }
}

fn capture_processes(logical: usize) -> Vec<ProcessRow> {
    let mut system = System::new();
    let refresh = ProcessRefreshKind::nothing().with_cpu().with_memory();
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, refresh);
    let started: std::collections::HashSet<_> = system.processes().keys().copied().collect();
    std::thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, refresh);
    let own = own_memory();
    let rows: Vec<_> = system.processes().values().filter_map(|process| {
        let name = process.name().to_string_lossy().trim().chars().take(170).collect::<String>();
        let pid = process.pid().as_u32();
        if name.is_empty() || pid == 0 { return None; }
        let parent = process.parent().map(|parent| parent.as_u32());
        Some((parent, ProcessRow {
            pid,
            can_end: process.start_time() > 0 && !protected_process(pid, &name),
            started_at: process.start_time(),
            name,
            cpu: started.contains(&process.pid()).then(|| (process.cpu_usage() / logical.max(1) as f32).clamp(0.0, 100.0)),
            memory: own.get(&pid).copied().unwrap_or_else(|| process.memory()),
        }))
    }).collect();
    by_program(rows, std::process::id())
}

/// Pages are drawn by processes of WebView2: they count for the program they work for, as in Task Manager. On their own
/// they hid most of what Aster itself uses. Aster's own second process is Aster too.
fn by_program(rows: Vec<(Option<u32>, ProcessRow)>, aster: u32) -> Vec<ProcessRow> {
    let page = |name: &str| name.eq_ignore_ascii_case("msedgewebview2.exe");
    let known: HashMap<u32, (Option<u32>, u64, bool, bool)> = rows.iter()
        .map(|(parent, row)| (row.pid, (*parent, row.started_at, page(&row.name), row.name.eq_ignore_ascii_case("aster.exe")))).collect();
    let program = |mut pid: u32| {
        // The number of a process that has ended may belong to a newer one: that is nobody's parent.
        for _ in 0..8 {
            let Some((parent, started, true, _)) = known.get(&pid) else { break };
            let Some(above) = parent.filter(|above| known.get(above).is_some_and(|(_, before, ..)| before <= started)) else { break };
            pid = above;
        }
        if known.contains_key(&aster) && known.get(&pid).is_some_and(|(.., own)| *own) { aster } else { pid }
    };
    let mut programs: HashMap<u32, ProcessRow> = HashMap::new();
    let mut parts = Vec::new();
    for (_, row) in rows {
        let of = program(row.pid);
        if of == row.pid { programs.insert(row.pid, row); } else { parts.push((of, row)); }
    }
    for (of, row) in parts {
        let Some(whole) = programs.get_mut(&of) else { programs.insert(row.pid, row); continue };
        whole.memory += row.memory;
        whole.cpu = match (whole.cpu, row.cpu) { (Some(one), Some(other)) => Some((one + other).min(100.0)), (one, other) => one.or(other) };
    }
    programs.into_values().collect()
}

/// The memory each process has for itself, which is what Task Manager shows: what it shares with others would be counted
/// once for each of them. Empty when Windows does not say.
#[cfg(windows)]
fn own_memory() -> HashMap<u32, u64> {
    // The beginning of SYSTEM_PROCESS_INFORMATION, as Windows has it since Vista.
    #[repr(C)]
    struct Entry { next: u32, threads: u32, own: i64, times: [u8; 40], name: [usize; 2], priority: i32, pid: usize }
    const PROCESSES: i32 = 5;
    const TOO_SMALL: i32 = 0xC0000004u32 as i32;
    #[link(name = "ntdll")]
    unsafe extern "system" { fn NtQuerySystemInformation(class: i32, data: *mut std::ffi::c_void, size: u32, needed: *mut u32) -> i32; }
    let mut found = HashMap::new();
    let mut data = vec![0u64; 128 * 1024];
    for _ in 0..4 {
        let size = data.len() * std::mem::size_of::<u64>();
        let mut needed = 0;
        match unsafe { NtQuerySystemInformation(PROCESSES, data.as_mut_ptr().cast(), size as u32, &mut needed) } {
            0 => {}
            // Programs can start between the two questions.
            TOO_SMALL => { data = vec![0; (needed as usize).max(size) / 8 + 32 * 1024]; continue; }
            _ => break,
        }
        let mut at = 0;
        while at + std::mem::size_of::<Entry>() <= size {
            let entry = unsafe { std::ptr::read_unaligned(data.as_ptr().cast::<u8>().add(at).cast::<Entry>()) };
            if entry.own > 0 { found.insert(entry.pid as u32, entry.own as u64); }
            if entry.next == 0 { break; }
            at += entry.next as usize;
        }
        break;
    }
    found
}
#[cfg(not(windows))]
fn own_memory() -> HashMap<u32, u64> { HashMap::new() }

#[cfg(test)]
#[test]
fn a_page_counts_for_the_program_it_works_for() {
    let row = |pid, name: &str, started_at, memory, cpu| ProcessRow { pid, name: name.into(), cpu, memory, started_at, can_end: false };
    let web = "msedgewebview2.exe";
    let rows = by_program(vec![
        (Some(1), row(10, "aster.exe", 100, 200, Some(1.0))), (Some(10), row(11, web, 101, 50, Some(2.0))), (Some(11), row(12, web, 102, 900, None)),
        (Some(1), row(20, "aster.exe", 90, 4, Some(0.5))), (Some(1), row(30, "mail.exe", 50, 70, None)), (Some(30), row(31, web, 51, 30, Some(3.0))),
        // Its parent has ended, and a younger program has the same number.
        (Some(41), row(40, web, 60, 5, None)), (Some(1), row(41, "game.exe", 500, 9, None)),
    ], 10);
    let of = |pid| rows.iter().find(|row| row.pid == pid).map(|row| (row.memory, row.cpu));
    assert_eq!((of(10), of(30), of(40), of(41)), (Some((1154, Some(3.5))), Some((100, Some(3.0))), Some((5, None)), Some((9, None))));
    assert_eq!(rows.len(), 4);
}

#[cfg(all(test, windows))]
#[test]
fn windows_says_how_much_memory_this_process_has_for_itself() {
    assert!(own_memory().get(&std::process::id()).is_some_and(|bytes| (100_000..8 << 30).contains(bytes)));
}

#[tauri::command]
pub(crate) async fn system_monitor_sample(include_processes: Option<bool>) -> Result<Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        static SYSTEM: OnceLock<Mutex<Monitor>> = OnceLock::new();
        let monitor = SYSTEM.get_or_init(|| Mutex::new(Monitor::new()));
        let (mut snapshot, logical) = {
            let mut state = monitor.lock().map_err(|_| "System monitor unavailable".to_owned())?;
            let sample = state.sample();
            (sample, state.system.cpus().len())
        };
        if include_processes.unwrap_or(true) {
            snapshot.processes = capture_processes(logical);
            snapshot.process_count = snapshot.processes.len();
        }
        Ok(snapshot)
    }).await.map_err(|_| "System monitor unavailable".to_owned())?
}

#[cfg(windows)]
mod performance {
    use super::DiskSample;
    use std::collections::{BTreeMap, HashMap};

    type Handle = usize;

    #[repr(C)]
    struct FormattedValue { status: u32, value: f64 }
    #[repr(C)]
    struct FormattedItem { name: *const u16, value: FormattedValue }

    const DOUBLE: u32 = 0x200;

    #[link(name = "pdh")]
    extern "system" {
        fn PdhOpenQueryW(source: *const u16, data: usize, query: *mut Handle) -> u32;
        fn PdhAddEnglishCounterW(query: Handle, path: *const u16, data: usize, counter: *mut Handle) -> u32;
        fn PdhCollectQueryData(query: Handle) -> u32;
        fn PdhGetFormattedCounterValue(counter: Handle, format: u32, kind: *mut u32, value: *mut FormattedValue) -> u32;
        fn PdhGetFormattedCounterArrayW(counter: Handle, format: u32, size: *mut u32, count: *mut u32, buffer: *mut FormattedItem) -> u32;
        fn PdhCloseQuery(query: Handle) -> u32;
    }

    pub struct Counters {
        query: Handle,
        gpu: Option<Handle>,
        gpu_memory: Option<Handle>,
        disk_read: Option<Handle>,
        disk_write: Option<Handle>,
        disk_read_instances: Option<Handle>,
        disk_write_instances: Option<Handle>,
    }

    impl Counters {
        pub fn open() -> Option<Self> {
            Self::open_for(true)
        }

        pub fn open_gpu() -> Option<Self> {
            Self::open_for(false)
        }

        /// The card alone: how busy it is, and its memory.
        pub fn open_card() -> Option<Self> {
            let mut counters = Self::open_for(false)?;
            let path: Vec<u16> = r"\GPU Adapter Memory(*)\Dedicated Usage".encode_utf16().chain(std::iter::once(0)).collect();
            let mut counter = 0;
            if unsafe { PdhAddEnglishCounterW(counters.query, path.as_ptr(), 0, &mut counter) } == 0 { counters.gpu_memory = Some(counter); }
            Some(counters)
        }

        pub fn open_memory() -> Option<Self> {
            let mut query = 0;
            if unsafe { PdhOpenQueryW(std::ptr::null(), 0, &mut query) } != 0 { return None; }
            // Made before the counter: leaving here closes the query.
            let mut counters = Self { query, gpu: None, gpu_memory: None, disk_read: None, disk_write: None,
                disk_read_instances: None, disk_write_instances: None };
            let path: Vec<u16> = r"\GPU Adapter Memory(*)\Dedicated Usage".encode_utf16().chain(std::iter::once(0)).collect();
            let mut counter = 0;
            if unsafe { PdhAddEnglishCounterW(query, path.as_ptr(), 0, &mut counter) } != 0 { return None; }
            counters.gpu_memory = Some(counter);
            Some(counters)
        }

        fn open_for(include_disks: bool) -> Option<Self> {
            let mut query = 0;
            if unsafe { PdhOpenQueryW(std::ptr::null(), 0, &mut query) } != 0 { return None; }
            let add = |path: &str| {
                let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
                let mut counter = 0;
                (unsafe { PdhAddEnglishCounterW(query, wide.as_ptr(), 0, &mut counter) } == 0).then_some(counter)
            };
            let counters = Self {
                query,
                gpu: add(r"\GPU Engine(*)\Utilization Percentage"),
                gpu_memory: include_disks.then(|| add(r"\GPU Adapter Memory(*)\Dedicated Usage")).flatten(),
                disk_read: include_disks.then(|| add(r"\PhysicalDisk(_Total)\Disk Read Bytes/sec")).flatten(),
                disk_write: include_disks.then(|| add(r"\PhysicalDisk(_Total)\Disk Write Bytes/sec")).flatten(),
                disk_read_instances: include_disks.then(|| add(r"\PhysicalDisk(*)\Disk Read Bytes/sec")).flatten(),
                disk_write_instances: include_disks.then(|| add(r"\PhysicalDisk(*)\Disk Write Bytes/sec")).flatten(),
            };
            (counters.gpu.is_some() || counters.disk_read.is_some() || counters.disk_write.is_some()
                || counters.disk_read_instances.is_some() || counters.disk_write_instances.is_some()).then_some(counters)
        }

        pub fn sample(&mut self) -> (Option<f64>, Option<f64>, Option<f64>) {
            if unsafe { PdhCollectQueryData(self.query) } != 0 { return (None, None, None); }
            (self.gpu.and_then(gpu), self.disk_read.and_then(value), self.disk_write.and_then(value))
        }

        /// Bytes in use on one card, every program together. Read after `sample`.
        pub(super) fn gpu_memory(&self, luid: &str) -> Option<u64> {
            let entries = formatted_entries(self.gpu_memory?);
            let mut used = entries.iter().filter(|(name, _)| name.get(..luid.len()).is_some_and(|start| start.eq_ignore_ascii_case(luid)))
                .map(|(_, bytes)| *bytes).peekable();
            used.peek()?;
            Some(used.sum::<f64>() as u64)
        }

        pub(super) fn disk_instances(&self) -> Vec<DiskSample> {
            let mut disks: BTreeMap<String, (Option<f64>, Option<f64>)> = BTreeMap::new();
            for (name, rate) in self.disk_read_instances.map(formatted_entries).unwrap_or_default() {
                if name != "_Total" { disks.entry(name).or_default().0 = Some(rate); }
            }
            for (name, rate) in self.disk_write_instances.map(formatted_entries).unwrap_or_default() {
                if name != "_Total" { disks.entry(name).or_default().1 = Some(rate); }
            }
            disks.into_iter().map(|(name, (read, write))| DiskSample { name, read, write }).collect()
        }
    }

    impl Drop for Counters {
        fn drop(&mut self) { unsafe { PdhCloseQuery(self.query); } }
    }

    fn valid(value: &FormattedValue) -> Option<f64> {
        (value.status < 2 && value.value.is_finite() && value.value >= 0.0).then_some(value.value)
    }

    fn value(counter: Handle) -> Option<f64> {
        let mut result = FormattedValue { status: 0, value: 0.0 };
        if unsafe { PdhGetFormattedCounterValue(counter, DOUBLE, std::ptr::null_mut(), &mut result) } != 0 { return None; }
        valid(&result)
    }

    fn formatted_entries(counter: Handle) -> Vec<(String, f64)> {
        let (mut bytes, mut count) = (0u32, 0u32);
        unsafe { PdhGetFormattedCounterArrayW(counter, DOUBLE, &mut bytes, &mut count, std::ptr::null_mut()); }
        if bytes < std::mem::size_of::<FormattedItem>() as u32 || bytes > 4 * 1024 * 1024 { return Vec::new(); }
        let mut storage = vec![0u64; (bytes as usize).div_ceil(std::mem::size_of::<u64>())];
        let first: *mut FormattedItem = storage.as_mut_ptr().cast();
        if unsafe { PdhGetFormattedCounterArrayW(counter, DOUBLE, &mut bytes, &mut count, first) } != 0 { return Vec::new(); }
        let capacity = storage.len() * std::mem::size_of::<u64>();
        if count as usize > capacity / std::mem::size_of::<FormattedItem>() { return Vec::new(); }
        let start = storage.as_ptr() as usize;
        let limit = start + capacity;
        let entries = unsafe { std::slice::from_raw_parts(first, count as usize) };
        let mut values = Vec::new();
        for item in entries {
            let Some(usage) = valid(&item.value) else { continue; };
            let address = item.name as usize;
            if address < start || address >= limit || address % 2 != 0 { continue; }
            let size = ((limit - address) / 2).min(512);
            let name = unsafe { std::slice::from_raw_parts(item.name, size) };
            let name = String::from_utf16_lossy(name.split(|ch| *ch == 0).next().unwrap_or_default());
            if !name.is_empty() { values.push((name, usage)); }
        }
        values
    }

    fn gpu(counter: Handle) -> Option<f64> {
        let mut engines = HashMap::<String, f64>::new();
        for (name, usage) in formatted_entries(counter) {
            let engine = name.split_once("_luid_").map_or(name.as_str(), |(_, key)| key);
            *engines.entry(engine.into()).or_default() += usage;
        }
        engines.into_values().reduce(f64::max).map(|usage| usage.clamp(0.0, 100.0))
    }
}

#[cfg(not(windows))]
mod performance {
    pub struct Counters;
    impl Counters {
        pub fn open() -> Option<Self> { None }
        pub fn open_gpu() -> Option<Self> { None }
        pub fn sample(&mut self) -> (Option<f64>, Option<f64>, Option<f64>) { (None, None, None) }
        pub(super) fn disk_instances(&self) -> Vec<super::DiskSample> { Vec::new() }
    }
}

const PROCESS_PROTECTED: &str = "This process is protected";
const PROCESS_GONE: &str = "This process has already ended";
const END_FAILED: &str = "Could not end the process";

pub(crate) fn protected_process(pid: u32, name: &str) -> bool {
    pid <= 4 || pid == std::process::id()
        || ["aster.exe", "msedgewebview2.exe", "explorer.exe", "system", "registry",
            "smss.exe", "csrss.exe", "wininit.exe", "winlogon.exe", "services.exe", "lsass.exe",
            "svchost.exe", "dwm.exe", "fontdrvhost.exe", "sihost.exe", "shellhost.exe"]
        .iter().any(|protected| name.eq_ignore_ascii_case(protected))
}

#[cfg(windows)]
fn end_process(pid: u32, started_at: u64) -> Result<(), &'static str> {
    if started_at == 0 { return Err(PROCESS_PROTECTED); }
    const EPOCH_DIFFERENCE_SECONDS: u64 = 11_644_473_600;
    end_verified_process(pid, |timestamp| (timestamp / 10_000_000).saturating_sub(EPOCH_DIFFERENCE_SECONDS) == started_at)
}

#[cfg(windows)]
pub(crate) fn end_window_process(pid: u32, created: u64) -> Result<(), &'static str> {
    if created == 0 { return Err(PROCESS_PROTECTED); }
    end_verified_process(pid, |timestamp| timestamp == created)
}

#[cfg(windows)]
pub(crate) fn can_request_window_close(pid: u32, expected: u64) -> bool {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    if expected == 0 || protected_process(pid, "") { return false; }
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle.is_null() { return false; }
    let handle = unsafe { OwnedHandle::from_raw_handle(handle) };
    if process_creation(handle.as_raw_handle()) != Some(expected) { return false; }
    interactive_process_name(handle.as_raw_handle(), pid).is_some_and(|name| {
        name.eq_ignore_ascii_case("explorer.exe") || !protected_process(pid, &name)
    })
}

#[cfg(windows)]
fn end_verified_process(pid: u32, identity_matches: impl FnOnce(u64) -> bool) -> Result<(), &'static str> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::{
        Foundation::{GetLastError, ERROR_INVALID_PARAMETER, WAIT_OBJECT_0, WAIT_TIMEOUT},
        System::Threading::{
            OpenProcess, TerminateProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
            PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
        },
    };

    if protected_process(pid, "") { return Err(PROCESS_PROTECTED); }
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE | PROCESS_TERMINATE, 0, pid) };
    if handle.is_null() {
        return Err(if unsafe { GetLastError() } == ERROR_INVALID_PARAMETER { PROCESS_GONE } else { PROCESS_PROTECTED });
    }
    // Identity checks and termination refer to this same process object, even if the PID is reused.
    let process = unsafe { OwnedHandle::from_raw_handle(handle) };
    let handle = process.as_raw_handle();
    if unsafe { WaitForSingleObject(handle, 0) } != WAIT_TIMEOUT { return Err(PROCESS_GONE); }
    let timestamp = process_creation(handle).ok_or(END_FAILED)?;
    if !identity_matches(timestamp) { return Err(PROCESS_GONE); }
    let name = interactive_process_name(handle, pid).ok_or(PROCESS_PROTECTED)?;
    if protected_process(pid, &name) { return Err(PROCESS_PROTECTED); }
    if unsafe { TerminateProcess(handle, 1) } == 0 { return Err(END_FAILED); }
    if unsafe { WaitForSingleObject(handle, 2500) } != WAIT_OBJECT_0 { return Err(END_FAILED); }
    Ok(())
}

#[cfg(windows)]
fn process_creation(handle: windows_sys::Win32::Foundation::HANDLE) -> Option<u64> {
    use windows_sys::Win32::{Foundation::FILETIME, System::Threading::GetProcessTimes};
    let (mut creation, mut exit, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    if unsafe { GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user) } == 0 { return None; }
    Some((u64::from(creation.dwHighDateTime) << 32) | u64::from(creation.dwLowDateTime))
}

#[cfg(windows)]
fn interactive_process_name(handle: windows_sys::Win32::Foundation::HANDLE, pid: u32) -> Option<String> {
    use windows_sys::Win32::System::{RemoteDesktop::ProcessIdToSessionId, Threading::{IsProcessCritical, QueryFullProcessImageNameW}};
    let (mut target_session, mut aster_session, mut critical) = (0, 0, 0);
    if unsafe {
        ProcessIdToSessionId(pid, &mut target_session) == 0
            || ProcessIdToSessionId(std::process::id(), &mut aster_session) == 0
            || IsProcessCritical(handle, &mut critical) == 0
    } || target_session != aster_session || target_session == 0 || critical != 0 {
        return None;
    }
    let mut path = vec![0u16; 32_768];
    let mut length = path.len() as u32;
    if unsafe { QueryFullProcessImageNameW(handle, 0, path.as_mut_ptr(), &mut length) } == 0 {
        return None;
    }
    let path = String::from_utf16_lossy(&path[..length as usize]);
    std::path::Path::new(&path).file_name()?.to_str().map(str::to_owned)
}

#[tauri::command]
pub(crate) async fn system_monitor_end_process(pid: u32, started_at: u64) -> Result<(), &'static str> {
    #[cfg(windows)]
    { tauri::async_runtime::spawn_blocking(move || end_process(pid, started_at)).await.map_err(|_| END_FAILED)? }
    #[cfg(not(windows))]
    { let _ = (pid, started_at); Err(PROCESS_PROTECTED) }
}

#[cfg(all(test, windows))]
mod process_tests {
    use super::*;

    #[test]
    fn termination_checks_identity_and_waits_for_the_selected_process() {
        assert_eq!(end_process(std::process::id(), 1), Err(PROCESS_PROTECTED));
        let program = std::env::var_os("SystemRoot").unwrap();
        let mut child = std::process::Command::new(std::path::PathBuf::from(program).join(r"System32\ping.exe"))
            .args(["-t", "127.0.0.1"]).stdout(std::process::Stdio::null()).spawn().unwrap();
        let pid = sysinfo::Pid::from_u32(child.id());
        let mut system = System::new();
        system.refresh_processes_specifics(ProcessesToUpdate::Some(&[pid]), true, ProcessRefreshKind::nothing());
        let started_at = system.process(pid).unwrap().start_time();
        let exact_creation = crate::launch_curtain::live_process_creation(child.id()).unwrap();
        assert_eq!(end_window_process(child.id(), exact_creation - 1), Err(PROCESS_GONE));
        let wrong_identity = end_process(child.id(), started_at.saturating_sub(1));
        let still_running = child.try_wait().unwrap().is_none();
        let outcome = end_process(child.id(), started_at);
        if outcome.is_err() { let _ = child.kill(); }
        assert!(child.wait().is_ok());
        assert_eq!(wrong_identity, Err(PROCESS_GONE));
        assert!(still_running);
        assert_eq!(outcome, Ok(()));
    }
}

#[derive(Clone, Copy, Serialize)]
pub(crate) struct SystemGlance {
    cpu: Option<f32>,
    gpu: Option<f64>,
    memory: Option<f32>,
}

#[derive(Default)]
struct GlanceMeter {
    system: System,
    counters: Option<performance::Counters>,
    last: Option<(Instant, SystemGlance)>,
}

impl GlanceMeter {
    fn sample(&mut self) -> SystemGlance {
        let now = Instant::now();
        if let Some((previous, snapshot)) = self.last {
            let elapsed = now.duration_since(previous);
            if elapsed < sysinfo::MINIMUM_CPU_UPDATE_INTERVAL.max(Duration::from_millis(600)) {
                return snapshot;
            }
            if elapsed > Duration::from_secs(15) {
                *self = Self::default();
            }
        }

        let measured = self.last.is_some();
        if !measured {
            self.counters = performance::Counters::open_gpu();
        }
        self.system.refresh_cpu_usage();
        self.system.refresh_memory();
        let gpu = self.counters.as_mut().and_then(|counters| counters.sample().0);
        let total = self.system.total_memory();
        let snapshot = SystemGlance {
            cpu: measured.then(|| self.system.global_cpu_usage().clamp(0.0, 100.0)),
            gpu: if measured { gpu } else { None },
            memory: (total > 0).then(|| (100.0 * self.system.used_memory() as f32 / total as f32).clamp(0.0, 100.0)),
        };
        self.last = Some((now, snapshot));
        snapshot
    }
}

#[tauri::command]
pub(crate) async fn system_monitor_glance() -> Result<SystemGlance, &'static str> {
    tauri::async_runtime::spawn_blocking(|| {
        static METER: OnceLock<Mutex<GlanceMeter>> = OnceLock::new();
        METER.get_or_init(|| Mutex::new(GlanceMeter::default())).lock()
            .map_err(|_| "System monitor unavailable").map(|mut meter| meter.sample())
    }).await.map_err(|_| "System monitor unavailable")?
}
