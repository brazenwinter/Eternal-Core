//! The power limit of a ROG Ally, through the ACPI device ASUS' own driver leaves on it (`\\.\ATKACPI`).
//!
//! The ids and the frame are those of G-Helper by seerge and Panel de Control by Hooandee (both GPL-3.0), written again
//! here. Nothing but the three limits and the power profile is ever written, and only after they answered a read.

use crate::handheld::{Limit, Limits, Order, Reading};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::ptr::{null, null_mut};
use std::time::Duration;
use windows_sys::Win32::Foundation::{GENERIC_READ, GENERIC_WRITE, INVALID_HANDLE_VALUE};
use windows_sys::Win32::Storage::FileSystem::{CreateFileW, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING};
use windows_sys::Win32::System::IO::DeviceIoControl;

const CONTROL: u32 = 0x0022_240C;
// "DSTS" and "DEVS", the two methods of the device: read and write.
const READ: u32 = 0x5354_5344;
const WRITE: u32 = 0x5356_4544;
/// Sustained limit, slow boost, fast boost, in the order they are written.
const RAILS: [u32; 3] = [0x0012_00A3, 0x0012_00A0, 0x0012_00C1];
const PROFILE: u32 = 0x0012_0075;

fn open() -> Option<OwnedHandle> {
    let path: Vec<u16> = r"\\.\ATKACPI".encode_utf16().chain([0]).collect();
    let handle = unsafe { CreateFileW(path.as_ptr(), GENERIC_READ | GENERIC_WRITE,
        FILE_SHARE_READ | FILE_SHARE_WRITE, null(), OPEN_EXISTING, 0, null_mut()) };
    (handle != INVALID_HANDLE_VALUE).then(|| unsafe { OwnedHandle::from_raw_handle(handle) })
}

/// Method, length of what follows, device id, value.
fn frame(method: u32, id: u32, value: u32) -> [u8; 16] {
    let mut bytes = [0; 16];
    for (field, number) in bytes.chunks_exact_mut(4).zip([method, 8, id, value]) { field.copy_from_slice(&number.to_le_bytes()); }
    bytes
}

fn send(device: &OwnedHandle, method: u32, id: u32, value: u32) -> Option<u32> {
    let input = frame(method, id, value);
    let mut output = [0u8; 16];
    let mut returned = 0;
    let ok = unsafe { DeviceIoControl(device.as_raw_handle(), CONTROL, input.as_ptr().cast(), input.len() as u32,
        output.as_mut_ptr().cast(), output.len() as u32, &mut returned, null_mut()) };
    (ok != 0).then(|| u32::from_le_bytes([output[0], output[1], output[2], output[3]]))
}

/// The device marks a setting it has with one bit above the value; anything else is not an answer.
fn decode(raw: u32) -> Option<u32> { (raw & 0x1_0000 != 0 && raw & !0x1_FFFF == 0).then_some(raw & 0xFFFF) }

fn get(device: &OwnedHandle, id: u32) -> Option<u32> { decode(send(device, READ, id, 0)?) }

fn set(device: &OwnedHandle, id: u32, value: u32) -> Option<()> { (send(device, WRITE, id, value)? == 1).then_some(()) }

fn watts(device: &OwnedHandle) -> Option<[u32; 3]> {
    let mut rails = [0; 3];
    for (value, id) in rails.iter_mut().zip(RAILS) { *value = get(device, id).filter(|watts| (1..=255).contains(watts))?; }
    Some(rails)
}

/// The boosts never go under what the model takes for them, however low the limit itself is.
fn rails(watts: u32, boost: [u32; 2]) -> [u32; 3] { [watts, watts.max(boost[0]), watts.max(boost[1])] }

/// Stops at the first refusal. Done only when the device reads all three back.
fn write(device: &OwnedHandle, rails: [u32; 3]) -> Option<()> {
    if !rails.iter().all(|watts| (1..=255).contains(watts)) { return None; }
    for (id, watts) in RAILS.into_iter().zip(rails) { set(device, id, watts)?; }
    for _ in 0..4 {
        if watts(device) == Some(rails) { return Some(()); }
        std::thread::sleep(Duration::from_millis(50));
    }
    None
}

pub(crate) fn perform(limits: Limits, boost: [u32; 2], order: Order) -> Option<Reading> {
    let device = open()?;
    let max = limits.top();
    match order {
        Order::Read => {}
        Order::Limit(watts) => write(&device, rails(watts.clamp(limits.min, max), boost))?,
        Order::Rails(values) => write(&device, values)?,
        // Balanced, turbo or silent. Choosing one makes the firmware set its own three limits again.
        Order::Mode(mode) => if mode <= 2 { set(&device, PROFILE, mode)? } else { return None },
        // Aster never drives the charge of an Ally: nothing says what the device has now.
        Order::Charge(_) => return None,
    }
    Some(Reading {
        mode: get(&device, PROFILE).filter(|mode| *mode <= 4),
        limit: watts(&device).map(|rails| Limit { min: limits.min, max, rails }),
        charge: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_request_is_four_little_endian_numbers() {
        assert_eq!(frame(WRITE, RAILS[0], 15), [0x44, 0x45, 0x56, 0x53, 8, 0, 0, 0, 0xA3, 0, 0x12, 0, 15, 0, 0, 0]);
        assert_eq!(&frame(READ, PROFILE, 0)[..4], b"DSTS");
        assert_eq!(&frame(WRITE, PROFILE, 0)[..4], b"DEVS");
    }

    #[test]
    fn only_a_marked_answer_is_a_value() {
        assert_eq!(decode(0x1_000F), Some(15));
        assert_eq!(decode(0x1_0000), Some(0));
        for raw in [0, 15, 0xFFFF_FFFE, 0x3_000F, 0x8001_000F] { assert_eq!(decode(raw), None, "{raw:#x}"); }
    }

    #[test]
    fn the_boosts_keep_their_own_minimum() {
        assert_eq!(rails(7, [14, 19]), [7, 14, 19]);
        assert_eq!(rails(7, [15, 15]), [7, 15, 15]);
        assert_eq!(rails(35, [14, 19]), [35, 35, 35]);
    }
}
