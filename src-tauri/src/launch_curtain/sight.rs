//! Whether the game under the launch window shows a picture yet, or still one flat colour.
//!
//! With Aster Vision the launch window goes by what the game really shows (Andrea, 28 Dec: «voglio che la finestra di
//! avvio ragioni in un modo nuovo»), not by how long its window has been still. Windows hands Aster a frame of the
//! game's window (Windows.Graphics.Capture), also while something covers it and while its program answers nobody.
//! Tried on Andrea's TV that day with Direct3D 11 and 12: 0.4 ms a look, the game at the same pace.
//! Nothing is shown and nothing is kept: a few lines of points are compared, and the capture is closed before the fade.

use super::*;
use std::sync::{atomic::{AtomicBool, AtomicU8}, Arc};
use windows::{
    core::Interface,
    Graphics::{Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem}, DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat}, SizeInt32},
    Win32::{
        Foundation::{HMODULE, HWND as WinHwnd},
        Graphics::{Direct3D::D3D_DRIVER_TYPE_HARDWARE, Direct3D11::*, Dxgi::{Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC}, IDXGIDevice}},
        System::WinRT::{Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess}, Graphics::Capture::IGraphicsCaptureItemInterop,
            RoInitialize, RO_INIT_MULTITHREADED},
    },
};

/// Nothing seen yet; Windows gives no picture of it; one flat colour and no new frame; frames of one flat colour; a picture.
const STARTING: u8 = 0;
const BLIND: u8 = 1;
const STILL: u8 = 2;
const FLAT: u8 = 3;
const PICTURE: u8 = 4;

/// Without a first frame by now the old rule decides.
const FIRST: Duration = Duration::from_millis(1500);
/// A game that draws one flat colour this long is shown all the same: its first scene may be a dark one. Twenty seconds
/// kept Burnout 3 covered for eleven while it was already running (Andrea, 28 Dec: «non lascia spazio alla finestra del gioco»).
const FLAT_LIMIT: Duration = Duration::from_secs(6);
/// One that draws nothing at all is loading.
const STILL_LIMIT: Duration = Duration::from_secs(120);
const LOOK: Duration = Duration::from_millis(50);
const LINES: u32 = 32;

/// Points that differ from the commonest colour, in ten thousand. Not from black: an empty window can be white.
fn varied(points: &[u32]) -> u32 {
    if points.is_empty() { return 0; }
    let part = |point: u32, shift: u32| (point >> shift & 255) as i32;
    let mut bins = vec![(0u32, 0u32); 4096];
    for &point in points {
        let bin = &mut bins[((point >> 20 & 15) << 8 | (point >> 12 & 15) << 4 | point >> 4 & 15) as usize];
        if bin.0 == 0 { bin.1 = point; }
        bin.0 += 1;
    }
    let common = bins.iter().max_by_key(|bin| bin.0).map_or(0, |bin| bin.1);
    let different = points.iter().filter(|point| [0, 8, 16].iter().any(|shift| (part(**point, *shift) - part(common, *shift)).abs() > 16)).count();
    (different as u64 * 10_000 / points.len() as u64) as u32
}
/// One point in a thousand: a small mark in the middle of a black screen is a picture, a stray point is not.
const VARIED: u32 = 10;

fn waits(state: u8, asked: Duration, flat: Duration) -> bool {
    match state {
        STARTING => asked < FIRST,
        STILL => asked < STILL_LIMIT,
        FLAT => flat < FLAT_LIMIT,
        _ => false,
    }
}

struct Eye { window: isize, state: Arc<AtomicU8>, stop: Arc<AtomicBool>, opened: Instant }
impl Drop for Eye { fn drop(&mut self) { self.stop.store(true, Ordering::Release); } }

impl Eye {
    fn open(window: HWND) -> Self {
        let (state, stop) = (Arc::new(AtomicU8::new(STARTING)), Arc::new(AtomicBool::new(false)));
        let eye = Self { window: window as isize, state: state.clone(), stop: stop.clone(), opened: Instant::now() };
        let window = window as isize;
        let started = std::thread::Builder::new().name("launch sight".into()).spawn(move || {
            // The capture is closed when `look` returns: only then is the picture told.
            let last = match unsafe { look(window, &state, &stop) } {
                Ok(last) => last,
                Err(error) => { crate::log::info(&format!("launch sight: Windows shows nothing of the window, {error}")); BLIND }
            };
            state.store(last, Ordering::Release);
        });
        if started.is_err() { eye.state.store(BLIND, Ordering::Release); }
        eye
    }
}

struct Capture { pool: Direct3D11CaptureFramePool, session: windows::Graphics::Capture::GraphicsCaptureSession }
impl Drop for Capture { fn drop(&mut self) { let _ = self.session.Close(); let _ = self.pool.Close(); } }

unsafe fn look(window: isize, state: &AtomicU8, stop: &AtomicBool) -> Result<u8, String> {
    let error = |step: &'static str| move |error: windows::core::Error| format!("{step}: {error}");
    unsafe { let _ = RoInitialize(RO_INIT_MULTITHREADED); }
    let (mut device, mut context) = (None, None);
    unsafe { D3D11CreateDevice(None, D3D_DRIVER_TYPE_HARDWARE, HMODULE::default(), D3D11_CREATE_DEVICE_BGRA_SUPPORT, None, D3D11_SDK_VERSION,
        Some(&mut device), None, Some(&mut context)) }.map_err(error("Direct3D"))?;
    let (device, context) = (device.ok_or("no device")?, context.ok_or("no device")?);
    let dxgi: IDXGIDevice = device.cast().map_err(error("device"))?;
    let direct3d: IDirect3DDevice = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi) }.and_then(|device| device.cast()).map_err(error("device"))?;
    let interop = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>().map_err(error("capture"))?;
    let item: GraphicsCaptureItem = unsafe { interop.CreateForWindow(WinHwnd(window as _)) }.map_err(error("window"))?;
    let mut size = item.Size().map_err(error("size"))?;
    let format = DirectXPixelFormat::B8G8R8A8UIntNormalized;
    let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&direct3d, format, 1, size).map_err(error("frames"))?;
    let session = pool.CreateCaptureSession(&item).map_err(error("session"))?;
    let capture = Capture { pool, session };
    // Windows 10 draws a yellow line around what is captured: there the old rule stays.
    capture.session.SetIsBorderRequired(false).map_err(error("border"))?;
    let _ = capture.session.SetIsCursorCaptureEnabled(false);
    capture.session.StartCapture().map_err(error("start"))?;

    let mut lines: Option<(ID3D11Texture2D, SizeInt32)> = None;
    let (mut turn, mut last_frame, mut seen) = (0u32, Instant::now(), None::<Instant>);
    while !stop.load(Ordering::Acquire) {
        if unsafe { IsWindow(window as HWND) } == 0 { return Err("it is gone".into()); }
        // A window that forbids being captured is black to Aster and whole to the player: the old rule decides.
        let mut hidden = 0;
        if unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetWindowDisplayAffinity(window as HWND, &mut hidden) } != 0
            && hidden != 0 { return Ok(BLIND); }
        let Ok(frame) = capture.pool.TryGetNextFrame() else {
            if state.load(Ordering::Acquire) == FLAT && last_frame.elapsed() > Duration::from_secs(1) { state.store(STILL, Ordering::Release); }
            // The picture is there and does not move: the one look counts.
            if seen.is_some_and(|at| at.elapsed() > Duration::from_millis(400)) { return Ok(PICTURE); }
            std::thread::sleep(LOOK);
            continue;
        };
        let first = state.load(Ordering::Acquire) == STARTING;
        last_frame = Instant::now();
        let content = frame.ContentSize().unwrap_or(size);
        if content.Width < 64 || content.Height < 64 {
            // Minimized, or not there yet.
        } else if content.Width != size.Width || content.Height != size.Height {
            size = content;
            let _ = frame.Close();
            capture.pool.Recreate(&direct3d, format, 1, size).map_err(error("frames"))?;
            seen = None;
            continue;
        } else {
            if lines.as_ref().is_none_or(|(_, of)| of.Width != size.Width || of.Height != size.Height) {
                let description = D3D11_TEXTURE2D_DESC { Width: size.Width as u32, Height: LINES, MipLevels: 1, ArraySize: 1, Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                    SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 }, Usage: D3D11_USAGE_STAGING, CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32, ..Default::default() };
                let mut texture = None;
                unsafe { device.CreateTexture2D(&description, None, Some(&mut texture)) }.map_err(error("texture"))?;
                lines = Some((texture.ok_or("no texture")?, size));
            }
            let Some((texture, _)) = lines.as_ref() else { return Err("no texture".into()) };
            let picture: ID3D11Texture2D = frame.Surface().and_then(|surface| surface.cast::<IDirect3DDxgiInterfaceAccess>())
                .and_then(|access| unsafe { access.GetInterface() }).map_err(error("frame"))?;
            // Below a title bar, and inside a frame: they are not the game's picture.
            let (wide, high) = (size.Width as u32, size.Height as u32);
            let (top, room) = (high * 8 / 100, high * 90 / 100);
            let step = (room / LINES).max(1);
            for line in 0..LINES {
                let y = (top + line * step + turn * 7 % step).min(high - 1);
                let part = D3D11_BOX { left: 0, top: y, front: 0, right: wide, bottom: y + 1, back: 1 };
                unsafe { context.CopySubresourceRegion(texture, 0, 0, line, 0, &picture, 0, Some(&part)); }
            }
            turn = turn.wrapping_add(1) % 1024;
            let mut map = D3D11_MAPPED_SUBRESOURCE::default();
            unsafe { context.Map(texture, 0, D3D11_MAP_READ, 0, Some(&mut map)) }.map_err(error("read"))?;
            let edge = (wide / 100).max(2);
            let mut points = Vec::with_capacity((LINES * (wide / 4 + 1)) as usize);
            for line in 0..LINES {
                let row = unsafe { std::slice::from_raw_parts((map.pData as *const u8).add((line * map.RowPitch) as usize).cast::<u32>(), wide as usize) };
                points.extend(row[edge as usize..(wide - edge) as usize].iter().step_by(4));
            }
            unsafe { context.Unmap(texture, 0); }
            if varied(&points) >= VARIED {
                if seen.is_some_and(|at| at.elapsed() >= Duration::from_millis(100)) { let _ = frame.Close(); return Ok(PICTURE); }
                seen.get_or_insert_with(Instant::now);
            } else {
                seen = None;
                // The first frame is what Windows had of the window: it says nothing of the game drawing.
                state.store(if first { STILL } else { FLAT }, Ordering::Release);
            }
        }
        let _ = frame.Close();
        std::thread::sleep(LOOK);
    }
    Ok(BLIND)
}

/// What a launch knows of its game's picture. Used only with Aster Vision on for that game.
#[derive(Default)]
pub(super) struct Sight { eye: Option<Eye>, asked: Option<Instant>, flat: Option<Instant>, told: bool, windows: u32 }

impl Sight {
    /// Looks at this window from now on. One that is already looked at stays as it is; a game that keeps changing window is
    /// left to the old rule.
    pub(super) fn follow(&mut self, window: HWND) {
        if self.eye.as_ref().is_some_and(|eye| eye.window == window as isize) { return; }
        let windows = self.windows + 1;
        *self = Self { eye: (windows <= 8).then(|| Eye::open(window)), windows: windows.min(9), ..Self::default() };
    }
    fn state(&self) -> Option<u8> { self.eye.as_ref().map(|eye| eye.state.load(Ordering::Acquire)) }

    /// The game's picture is there, in this window.
    pub(super) fn shows(&self, window: HWND) -> bool {
        self.eye.as_ref().is_some_and(|eye| eye.window == window as isize) && self.state() == Some(PICTURE)
    }

    /// Whether this window shows its picture, or nothing yet. None when Aster cannot tell.
    pub(super) fn sees(&self, window: HWND) -> Option<bool> {
        match self.state().filter(|_| self.eye.as_ref().is_some_and(|eye| eye.window == window as isize))? {
            PICTURE => Some(true),
            STILL | FLAT => Some(false),
            _ => None,
        }
    }

    /// Asked when everything else is ready: the launch window stays while the game has nothing to show.
    pub(super) fn waits(&mut self, id: &str, now: Instant) -> bool {
        let Some(state) = self.state() else { return false };
        let asked = *self.asked.get_or_insert(now);
        if state == FLAT { self.flat.get_or_insert(now); } else { self.flat = None; }
        let stays = waits(state, now.saturating_duration_since(asked), self.flat.map_or(Duration::ZERO, |at| now.saturating_duration_since(at)));
        if !stays && !self.told {
            self.told = true;
            crate::log::info(&format!("launch {id}: the game {} {} ms after its window was ready, looked at for {} ms", match state {
                PICTURE => "shows its picture", BLIND => "can't be looked at, shown as before", STARTING => "gave no frame, shown as before", _ => "still shows one flat colour, shown all the same" },
                now.saturating_duration_since(asked).as_millis(), self.eye.as_ref().map_or(0, |eye| eye.opened.elapsed().as_millis())));
        }
        stays
    }

    /// The game's window is there and still loading: the launch is going on.
    pub(super) fn loading(&self) -> bool {
        matches!(self.state(), Some(STILL | FLAT)) && self.eye.as_ref().is_some_and(|eye| eye.opened.elapsed() < Duration::from_secs(300)
            && unsafe { IsWindow(eye.window as HWND) } != 0)
    }
}

#[test]
fn one_flat_colour_is_not_a_picture_and_a_small_mark_is() {
    for colour in [0xFF00_0000u32, 0xFFFF_FFFF, 0xFF20_3040] { assert_eq!(varied(&vec![colour; 20_000]), 0); }
    let mut points = vec![0xFF00_0000u32; 20_000];
    points[5] = 0xFFFF_FFFF;
    assert!(varied(&points) < VARIED, "a stray point");
    for point in &mut points[100..140] { *point = 0xFFFF_FFFF; }
    assert!(varied(&points) >= VARIED);
    // A black that is not quite even stays black.
    for (at, point) in points.iter_mut().enumerate() { *point = 0xFF00_0000 | (at as u32 % 9); }
    assert_eq!(varied(&points), 0);
    assert_eq!(varied(&[]), 0);
}

#[test]
fn the_launch_window_waits_for_a_picture_and_never_for_ever() {
    let s = Duration::from_secs;
    assert!(waits(STILL, s(90), Duration::ZERO), "still loading");
    assert!(!waits(STILL, s(120), Duration::ZERO));
    assert!(waits(FLAT, s(300), s(5)));
    assert!(!waits(FLAT, s(6), s(6)), "a dark first scene is shown");
    assert!(waits(STARTING, s(1), Duration::ZERO) && !waits(STARTING, s(2), Duration::ZERO));
    for state in [BLIND, PICTURE] { assert!(!waits(state, Duration::ZERO, Duration::ZERO)); }
}
