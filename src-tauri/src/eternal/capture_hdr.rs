//! Core 2.4.0: screenshots when Windows HDR is on (his 2.3.0 tour: the Media widget's pictures were "blown out, too
//! bright"). Core keeps Windows HDR on by default since 2.1.0, and 1.4.0's capture asked Windows for 8-bit BGRA frames.
//! From an HDR desktop that's a straight clip of the linear picture, with no tone mapping: whites and skies wash out.
//!
//! Now, when the screen being captured is in HDR, the picture is taken as 16-bit float scRGB (Windows Graphics Capture's
//! R16G16B16A16Float, or Desktop Duplication's), the way Game Bar takes HDR screenshots, and turned into an SDR PNG here:
//! 1. scRGB is linear light with 1.0 = 80 nits. Windows draws SDR content (the desktop, Core itself) at the "SDR content
//!    brightness" the user set, its SDR white level (DisplayConfig's SDR_WHITE_LEVEL, 1000 = 80 nits). Dividing by that
//!    white puts SDR white at 1.0 again, so Core's own pages come out exactly as they look in SDR.
//! 2. Anything brighter (a game's HDR highlights) is rolled off smoothly from 80% of SDR white up to the picture's own
//!    brightest value, which lands on white; it works on the largest of R, G and B so colours keep their hue, instead of
//!    clipping channel by channel. A picture with nothing above SDR white is left exactly as it is.
//! 3. Colours outside sRGB (scRGB's negative values) are clamped, and the sRGB curve is applied.
//! With HDR off nothing changes: the 8-bit path stays as it was.
//! The conversion is plain arithmetic, tested below on every platform; the display queries are Windows only.
#![cfg_attr(not(windows), allow(dead_code))]

/// Where the roll-off starts, as a share of SDR white.
const KNEE: f32 = 0.8;

/// IEEE 754 half to f32 (no `half` crate for one function).
pub(crate) fn half_to_f32(bits: u16) -> f32 {
    let sign = if bits & 0x8000 != 0 { -1.0 } else { 1.0 };
    let exponent = ((bits >> 10) & 0x1f) as i32;
    let mantissa = (bits & 0x3ff) as f32;
    match exponent {
        0 => sign * mantissa * 2f32.powi(-24),
        31 => if mantissa == 0.0 { sign * f32::INFINITY } else { f32::NAN },
        _ => sign * (1.0 + mantissa / 1024.0) * 2f32.powi(exponent - 15),
    }
}

/// Linear light (0 to 1) to an 8-bit sRGB value.
fn srgb8(linear: f32) -> u8 {
    let v = if linear.is_nan() { 0.0 } else { linear.clamp(0.0, 1.0) };
    let encoded = if v <= 0.003_130_8 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 };
    (encoded * 255.0 + 0.5).floor().clamp(0.0, 255.0) as u8
}

/// The highlight roll-off on the largest channel `m` (SDR white = 1.0): identity up to the knee, then an extended
/// Reinhard shoulder that brings the picture's own brightest value, `peak`, to white. A picture with nothing above SDR
/// white (Core's own pages, an SDR game) is left exactly as it is.
fn roll_off(m: f32, peak: f32) -> f32 {
    if m <= KNEE || peak <= 1.0 { return m; }
    let room = 1.0 - KNEE;
    let t = (m - KNEE) / room;
    let top = ((peak - KNEE) / room).max(t);
    KNEE + room * (t * (1.0 + t / (top * top)) / (1.0 + t))
}

/// One scRGB pixel (linear, 1.0 = 80 nits) to sRGB 8-bit, with SDR white at `white_nits` and the picture's brightest
/// value (largest channel, scRGB) at `peak`.
pub(crate) fn tone_map_pixel(r: f32, g: f32, b: f32, white_nits: f32, peak: f32) -> [u8; 3] {
    let scale = 80.0 / white_nits.max(80.0);
    let clean = |v: f32| if v.is_finite() { (v * scale).max(0.0) } else { 0.0 };
    let (r, g, b) = (clean(r), clean(g), clean(b));
    let m = r.max(g).max(b);
    let k = if m > KNEE { roll_off(m, (peak * scale).max(m)) / m } else { 1.0 };
    [srgb8(r * k), srgb8(g * k), srgb8(b * k)]
}

/// A whole picture: rows of RGBA half floats (`row_pitch` bytes apart) to packed RGBA 8-bit, alpha opaque. The first pass
/// finds the brightest value (capped at 10,000 nits), the second maps every pixel.
pub(crate) fn tone_map_rgba16f(raw: &[u8], width: usize, height: usize, row_pitch: usize, white_nits: f32) -> Vec<u8> {
    let mut out = vec![0u8; width * height * 4];
    let half = |at: usize| half_to_f32(u16::from_le_bytes([raw[at], raw[at + 1]]));
    let rows = (0..height).filter(|y| y * row_pitch + width * 8 <= raw.len());
    let mut peak = 0f32;
    for y in rows.clone() {
        for x in 0..width {
            let at = y * row_pitch + x * 8;
            for c in 0..3 { let v = half(at + c * 2); if v.is_finite() && v > peak { peak = v; } }
        }
    }
    let peak = peak.min(10_000.0 / 80.0);
    for y in rows {
        for x in 0..width {
            let at = y * row_pitch + x * 8;
            let [r, g, b] = tone_map_pixel(half(at), half(at + 2), half(at + 4), white_nits, peak);
            let to = (y * width + x) * 4;
            out[to..to + 4].copy_from_slice(&[r, g, b, 255]);
        }
    }
    out
}

/// Writes packed RGBA 8-bit as a PNG.
pub(crate) fn save_png(path: &std::path::Path, rgba: &[u8], width: u32, height: u32) -> Result<(), String> {
    image::save_buffer_with_format(path, rgba, width, height, image::ExtendedColorType::Rgba8, image::ImageFormat::Png)
        .map_err(|error| format!("The screenshot didn't save ({error})"))
}

/// Whether the screen is in HDR, and its SDR white level in nits (Windows' "SDR content brightness").
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct ScreenLight { pub hdr: bool, pub white_nits: f32 }

#[cfg(windows)]
pub(crate) fn screen_light(hmonitor: isize) -> Option<ScreenLight> {
    use std::mem::size_of;
    use windows_sys::Win32::{
        Devices::Display::{
            DisplayConfigGetDeviceInfo, GetDisplayConfigBufferSizes, QueryDisplayConfig, DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO,
            DISPLAYCONFIG_DEVICE_INFO_GET_SDR_WHITE_LEVEL, DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, DISPLAYCONFIG_DEVICE_INFO_HEADER,
            DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO, DISPLAYCONFIG_MODE_INFO, DISPLAYCONFIG_PATH_INFO, DISPLAYCONFIG_SDR_WHITE_LEVEL,
            DISPLAYCONFIG_SOURCE_DEVICE_NAME, QDC_ONLY_ACTIVE_PATHS,
        },
        Foundation::{ERROR_SUCCESS, LUID, POINT},
        Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITORINFOEXW, MONITOR_DEFAULTTOPRIMARY},
    };
    fn header<T>(kind: i32, adapter: LUID, id: u32) -> DISPLAYCONFIG_DEVICE_INFO_HEADER {
        DISPLAYCONFIG_DEVICE_INFO_HEADER { r#type: kind, size: size_of::<T>() as u32, adapterId: adapter, id }
    }
    let name_of = |text: &[u16]| { let end = text.iter().position(|unit| *unit == 0).unwrap_or(text.len()); String::from_utf16_lossy(&text[..end]) };

    // The screen's GDI name ("\\.\DISPLAY1"): the primary when Core captures "the screen".
    let monitor = if hmonitor != 0 { hmonitor as windows_sys::Win32::Graphics::Gdi::HMONITOR }
        else { crate::eternal::screen_choice::chosen_monitor().unwrap_or_else(|| unsafe { MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY) }) };
    let mut info = MONITORINFOEXW::default();
    info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
    if unsafe { GetMonitorInfoW(monitor, &mut info as *mut MONITORINFOEXW as *mut MONITORINFO) } == 0 { return None; }
    let device = name_of(&info.szDevice[..]);

    let (mut paths, mut modes) = (0u32, 0u32);
    if unsafe { GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut paths, &mut modes) } != ERROR_SUCCESS || paths == 0 || paths > 128 || modes > 512 { return None; }
    let mut path_data = vec![DISPLAYCONFIG_PATH_INFO::default(); paths as usize];
    let mut mode_data = vec![DISPLAYCONFIG_MODE_INFO::default(); modes as usize];
    if unsafe { QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &mut paths, path_data.as_mut_ptr(), &mut modes, mode_data.as_mut_ptr(), std::ptr::null_mut()) } != ERROR_SUCCESS {
        return None;
    }
    path_data.truncate(paths as usize);
    for path in path_data {
        let mut source = DISPLAYCONFIG_SOURCE_DEVICE_NAME {
            header: header::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>(DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, path.sourceInfo.adapterId, path.sourceInfo.id),
            ..Default::default()
        };
        if unsafe { DisplayConfigGetDeviceInfo(&mut source.header) } != 0 || name_of(&source.viewGdiDeviceName[..]) != device { continue; }
        let target = path.targetInfo;
        let mut color = DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO {
            header: header::<DISPLAYCONFIG_GET_ADVANCED_COLOR_INFO>(DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO, target.adapterId, target.id),
            ..Default::default()
        };
        if unsafe { DisplayConfigGetDeviceInfo(&mut color.header) } != 0 { return None; }
        // advancedColorEnabled (bit 1) and not wideColorEnforced (bit 2): HDR, not just wide colour.
        let bits = unsafe { color.Anonymous.Anonymous._bitfield };
        let hdr = bits & 0x2 != 0 && bits & 0x4 == 0;
        let mut white = DISPLAYCONFIG_SDR_WHITE_LEVEL {
            header: header::<DISPLAYCONFIG_SDR_WHITE_LEVEL>(DISPLAYCONFIG_DEVICE_INFO_GET_SDR_WHITE_LEVEL, target.adapterId, target.id),
            SDRWhiteLevel: 0,
        };
        let white_nits = if unsafe { DisplayConfigGetDeviceInfo(&mut white.header) } == 0 && white.SDRWhiteLevel > 0 {
            white.SDRWhiteLevel as f32 / 1000.0 * 80.0
        } else { 80.0 };
        return Some(ScreenLight { hdr, white_nits });
    }
    None
}

#[cfg(not(windows))]
pub(crate) fn screen_light(_: isize) -> Option<ScreenLight> { None }

#[cfg(test)]
mod tests {
    use super::*;

    fn half(value: f32) -> u16 {
        // Enough for the test values (normal numbers, no rounding cases).
        if value == 0.0 { return 0; }
        let bits = value.to_bits();
        let sign = ((bits >> 16) & 0x8000) as u16;
        let exponent = ((bits >> 23) & 0xff) as i32 - 127 + 15;
        let mantissa = ((bits >> 13) & 0x3ff) as u16;
        sign | ((exponent as u16) << 10) | mantissa
    }

    #[test]
    fn halves_read_back() {
        for value in [0.0f32, 1.0, 0.5, 2.5, 12.5, -0.25] { assert_eq!(half_to_f32(half(value)), value); }
        assert_eq!(half_to_f32(0x3c00), 1.0);
    }

    #[test]
    fn an_sdr_page_on_an_hdr_screen_comes_out_as_it_looks() {
        // Windows draws SDR white at the SDR white level: 240 nits is 3.0 in scRGB. With nothing brighter, white is 255.
        assert_eq!(tone_map_pixel(3.0, 3.0, 3.0, 240.0, 3.0), [255, 255, 255]);
        // Mid grey of an SDR page (18% linear) comes out as sRGB 118, as it would in SDR.
        let grey = 0.18 * 3.0;
        assert_eq!(tone_map_pixel(grey, grey, grey, 240.0, 3.0), [118, 118, 118]);
        assert_eq!(tone_map_pixel(0.0, 0.0, 0.0, 240.0, 3.0), [0, 0, 0]);
    }

    #[test]
    fn highlights_roll_off_instead_of_clipping() {
        let peak = 1000.0 / 80.0;
        // Brighter stays brighter all the way up, and the picture's peak lands on white.
        let half_peak = tone_map_pixel(peak / 2.0, peak / 2.0, peak / 2.0, 200.0, peak)[0];
        let at_peak = tone_map_pixel(peak, peak, peak, 200.0, peak)[0];
        let sdr_white = tone_map_pixel(2.5, 2.5, 2.5, 200.0, peak)[0];
        assert!(sdr_white < half_peak && half_peak < at_peak && at_peak == 255, "{sdr_white} {half_peak} {at_peak}");
        // A bright orange keeps its hue: red over green over blue, and green isn't pushed to white.
        let [r, g, b] = tone_map_pixel(12.0, 6.0, 1.0, 200.0, peak);
        assert!(r > g && g > b && g < 250, "hue kept: {r} {g} {b}");
        // Below the knee nothing moves, even in a picture with highlights.
        let dim = 0.5 * 2.5;
        assert_eq!(tone_map_pixel(dim, dim, dim, 200.0, peak), tone_map_pixel(dim, dim, dim, 200.0, 2.5));
    }

    #[test]
    fn out_of_gamut_and_broken_values_are_safe() {
        assert_eq!(tone_map_pixel(-0.5, f32::NAN, 0.0, 200.0, 2.5), [0, 0, 0]);
        assert_eq!(tone_map_pixel(f32::INFINITY, 0.0, 0.0, 200.0, 2.5), [0, 0, 0]);
    }

    #[test]
    fn a_picture_with_row_padding() {
        let (w, h, pitch) = (2usize, 2usize, 24usize);
        let mut raw = vec![0u8; pitch * h];
        for y in 0..h { for x in 0..w { let at = y * pitch + x * 8; for c in 0..3 { raw[at + c * 2..at + c * 2 + 2].copy_from_slice(&half(2.5).to_le_bytes()); } } }
        // 2.5 in scRGB is SDR white at 200 nits: every pixel white, the padding skipped.
        let out = tone_map_rgba16f(&raw, w, h, pitch, 200.0);
        assert_eq!(out.len(), w * h * 4);
        assert!(out.chunks(4).all(|px| px == [255, 255, 255, 255]), "{out:?}");
    }
}
