//! Core Control's virtual Xbox pads, one per player (Mark II spec › Drivers and safety). Two drivers sit behind
//! one switch (`CHOICE`): Vibeshine's virtual gamepad driver (libvirtualgamepad), which Aster already speaks for
//! its DualSense-as-Xbox launches (src-tauri/src/dualsense_xbox.rs, protocol version 2), when it's installed;
//! otherwise ViGEmBus 1.22, which Core's setup installs (talked to through the `vigem-client` crate).

use super::engine::Report;
use std::io;

/// Which driver Core Control uses. `Auto`: Vibeshine's when it's on this PC, else ViGEmBus.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[allow(dead_code)]
pub enum Choice { Auto, VibeshineOnly, ViGEmOnly }

/// The one switch in code that chooses the driver.
pub const CHOICE: Choice = Choice::Auto;

#[derive(Clone, Copy, PartialEq, Eq, Debug, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Driver { Vibeshine, Vigem }

/// The driver Core Control would use now, if any is installed.
pub fn driver() -> Option<Driver> {
    let vibeshine = || vibeshine::present().then_some(Driver::Vibeshine);
    let vigem = || vigem::present().then_some(Driver::Vigem);
    match CHOICE {
        Choice::Auto => vibeshine().or_else(vigem),
        Choice::VibeshineOnly => vibeshine(),
        Choice::ViGEmOnly => vigem(),
    }
}

pub fn installed() -> (bool, bool) { (vibeshine::present(), vigem::present()) }

/// One virtual Xbox pad. Dropping it unplugs it.
pub enum Pad {
    #[cfg(windows)]
    Vibeshine(vibeshine::Pad),
    #[cfg(windows)]
    Vigem(vigem::Pad),
    #[allow(dead_code)]
    None,
}

impl Pad {
    pub fn open(driver: Driver) -> io::Result<Pad> {
        #[cfg(windows)]
        {
            match driver {
                Driver::Vibeshine => vibeshine::Pad::open().map(Pad::Vibeshine),
                Driver::Vigem => vigem::Pad::open().map(Pad::Vigem),
            }
        }
        #[cfg(not(windows))]
        { let _ = driver; Err(io::Error::new(io::ErrorKind::Unsupported, "virtual pads need Windows")) }
    }

    /// Sends a report when it differs from the last one.
    pub fn update(&mut self, report: Report) -> io::Result<()> {
        match self {
            #[cfg(windows)]
            Pad::Vibeshine(pad) => pad.update(report),
            #[cfg(windows)]
            Pad::Vigem(pad) => pad.update(report),
            Pad::None => Ok(()),
        }
    }

    /// The game's newest rumble request (low, high motor, 0..65535), if one came since the last call.
    pub fn feedback(&mut self) -> Option<(u16, u16)> {
        match self {
            #[cfg(windows)]
            Pad::Vibeshine(pad) => pad.feedback(),
            #[cfg(windows)]
            Pad::Vigem(pad) => pad.feedback(),
            Pad::None => None,
        }
    }
}

#[cfg(windows)]
mod vibeshine {
    use super::Report;
    use std::io;
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use std::ptr::{null, null_mut};
    use windows_sys::core::GUID;
    use windows_sys::Win32::Devices::DeviceAndDriverInstallation::{CM_Get_Device_Interface_List_SizeW, CM_Get_Device_Interface_ListW};
    use windows_sys::Win32::Foundation::{ERROR_BUSY, GENERIC_READ, GENERIC_WRITE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Storage::FileSystem::{CreateFileW, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING};
    use windows_sys::Win32::System::IO::DeviceIoControl;

    // libvirtualgamepad/protocol.h, version 2 (the same constants as dualsense_xbox.rs).
    const INTERFACE: GUID = GUID { data1: 0x27debbf5, data2: 0x1d1e, data3: 0x4e9c, data4: [0x90, 0x6d, 0xd1, 0x04, 0xb1, 0x41, 0x8b, 0x2b] };
    const PROTOCOL: u16 = 2;
    const XBOX_ONE: u16 = 3;
    const QUERY_DRIVER: u32 = 0x800;
    const CREATE_CONTROLLER: u32 = 0x801;
    const DESTROY_CONTROLLER: u32 = 0x802;
    const SUBMIT_INPUT: u32 = 0x803;
    const POLL_FEEDBACK: u32 = 0x804;
    const XBOX_RUMBLE: u16 = 4;

    fn header<const N: usize>(id: Option<u32>) -> [u8; N] {
        let mut bytes = [0; N];
        bytes[..4].copy_from_slice(&(N as u32).to_le_bytes());
        bytes[4..6].copy_from_slice(&PROTOCOL.to_le_bytes());
        if let Some(id) = id { bytes[8..12].copy_from_slice(&id.to_le_bytes()); }
        bytes
    }

    fn send(handle: &OwnedHandle, function: u32, input: &[u8], output: &mut [u8]) -> io::Result<usize> {
        let code = (0x22u32 << 16) | (3 << 14) | (function << 2);
        let mut written = 0;
        let ok = unsafe { DeviceIoControl(handle.as_raw_handle(), code, input.as_ptr().cast(), input.len() as u32,
            if output.is_empty() { null_mut() } else { output.as_mut_ptr().cast() }, output.len() as u32, &mut written, null_mut()) };
        if ok == 0 { Err(io::Error::last_os_error()) } else { Ok(written as usize) }
    }

    fn path() -> Option<Vec<u16>> {
        let mut size = 0;
        if unsafe { CM_Get_Device_Interface_List_SizeW(&mut size, &INTERFACE, null(), 0) } != 0 || !(2..=32768).contains(&size) { return None; }
        let mut paths = vec![0u16; size as usize];
        if unsafe { CM_Get_Device_Interface_ListW(&INTERFACE, null(), paths.as_mut_ptr(), size, 0) } != 0 || paths[0] == 0 { return None; }
        Some(paths)
    }

    pub fn present() -> bool { path().is_some() }

    pub struct Pad { handle: OwnedHandle, id: u32, last: Option<Report> }

    impl Pad {
        pub fn open() -> io::Result<Self> {
            let paths = path().ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "Vibeshine's virtual gamepad driver isn't installed"))?;
            let handle = unsafe { CreateFileW(paths.as_ptr(), GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, null(), OPEN_EXISTING, 0, null_mut()) };
            if handle == INVALID_HANDLE_VALUE { return Err(io::Error::last_os_error()); }
            let handle = unsafe { OwnedHandle::from_raw_handle(handle) };
            let mut capability = [0u8; 28];
            let size = send(&handle, QUERY_DRIVER, &header::<8>(None), &mut capability)?;
            if size != capability.len() || u16::from_le_bytes([capability[4], capability[5]]) != PROTOCOL
                || u32::from_le_bytes(capability[12..16].try_into().unwrap_or_default()) & (1 << (XBOX_ONE - 1)) == 0 {
                return Err(io::Error::new(io::ErrorKind::Unsupported, "the virtual gamepad driver has no Xbox pads"));
            }
            let slots = u32::from_le_bytes(capability[20..24].try_into().unwrap_or_default()).clamp(1, 64);
            for id in 0..slots {
                let mut create = header::<16>(Some(id));
                create[12..14].copy_from_slice(&XBOX_ONE.to_le_bytes());
                match send(&handle, CREATE_CONTROLLER, &create, &mut []) {
                    Ok(_) => return Ok(Self { handle, id, last: None }),
                    Err(error) if error.raw_os_error() == Some(ERROR_BUSY as i32) => continue,
                    Err(error) => return Err(error),
                }
            }
            Err(io::Error::from_raw_os_error(ERROR_BUSY as i32))
        }

        pub fn update(&mut self, report: Report) -> io::Result<()> {
            if self.last == Some(report) { return Ok(()); }
            let mut bytes = header::<28>(Some(self.id));
            bytes[12..16].copy_from_slice(&u32::from(report.buttons).to_le_bytes());
            for (chunk, axis) in bytes[16..24].chunks_exact_mut(2).zip([report.lx, report.ly, report.rx, report.ry]) {
                chunk.copy_from_slice(&axis.to_le_bytes());
            }
            bytes[24] = report.lt;
            bytes[25] = report.rt;
            crate::guide::note_virtual_pad_report();
            send(&self.handle, SUBMIT_INPUT, &bytes, &mut [])?;
            self.last = Some(report);
            Ok(())
        }

        pub fn feedback(&mut self) -> Option<(u16, u16)> {
            let mut event = [0u8; 48];
            let size = send(&self.handle, POLL_FEEDBACK, &header::<12>(Some(self.id)), &mut event).ok()?;
            (size == event.len() && u16::from_le_bytes([event[12], event[13]]) == XBOX_RUMBLE)
                .then(|| (u16::from_le_bytes([event[16], event[17]]), u16::from_le_bytes([event[18], event[19]])))
        }
    }

    impl Drop for Pad {
        fn drop(&mut self) {
            let _ = self.update(Report::default());
            let _ = send(&self.handle, DESTROY_CONTROLLER, &header::<12>(Some(self.id)), &mut []);
        }
    }
}

#[cfg(not(windows))]
mod vibeshine { pub fn present() -> bool { false } }

#[cfg(windows)]
mod vigem {
    use super::Report;
    use std::io;
    use std::sync::{Arc, Mutex};

    pub fn present() -> bool { vigem_client::Client::connect().is_ok() }

    pub struct Pad {
        target: vigem_client::XTarget,
        last: Option<Report>,
        rumble: Arc<Mutex<Option<(u16, u16)>>>,
        _listener: Option<std::thread::JoinHandle<()>>,
    }

    fn other(error: impl std::fmt::Debug) -> io::Error { io::Error::other(format!("ViGEmBus: {error:?}")) }

    impl Pad {
        pub fn open() -> io::Result<Self> {
            let client = vigem_client::Client::connect().map_err(other)?;
            let mut target = vigem_client::XTarget::new(client, vigem_client::TargetId::XBOX360_WIRED);
            target.plugin().map_err(other)?;
            target.wait_ready().map_err(other)?;
            let rumble = Arc::new(Mutex::new(None));
            let sink = rumble.clone();
            // The game's vibration arrives on its own thread, which ends when the pad is unplugged.
            let listener = target.request_notification().ok().map(|request| request.spawn_thread(move |_, data| {
                let scale = |motor: u8| u16::from(motor) * 257;
                if let Ok(mut slot) = sink.lock() { *slot = Some((scale(data.large_motor), scale(data.small_motor))); }
            }));
            Ok(Self { target, last: None, rumble, _listener: listener })
        }

        pub fn update(&mut self, report: Report) -> io::Result<()> {
            if self.last == Some(report) { return Ok(()); }
            let gamepad = vigem_client::XGamepad {
                buttons: vigem_client::XButtons(report.buttons),
                left_trigger: report.lt, right_trigger: report.rt,
                thumb_lx: report.lx, thumb_ly: report.ly, thumb_rx: report.rx, thumb_ry: report.ry,
            };
            crate::guide::note_virtual_pad_report();
            self.target.update(&gamepad).map_err(other)?;
            self.last = Some(report);
            Ok(())
        }

        pub fn feedback(&mut self) -> Option<(u16, u16)> { self.rumble.lock().ok()?.take() }
    }

    impl Drop for Pad {
        fn drop(&mut self) {
            let _ = self.target.update(&vigem_client::XGamepad::default());
            let _ = self.target.unplug();
        }
    }
}

#[cfg(not(windows))]
mod vigem { pub fn present() -> bool { false } }
