//! What Core Control reads from a pad beyond its buttons and sticks (Core 3.0.0): the gyro, the accelerometer and the trackpads,
//! through SDL 3.4.16's gamepad sensor and touchpad calls. Core only shows what's real: a pad whose SDL driver reports no gyro has
//! `gyro: None`, and the page then never shows a Gyro stop for it.
//!
//! guide.rs's controller loop owns SDL. It hands this module SDL's own library handle once (`Reader::new`), and for each pad the
//! gamepad handle (`Reader::read`). Sensors are switched on only while Core Control's engine reads live (a game, the page or the
//! tester), because a gyro report costs a wireless pad battery.

use serde::Serialize;

/// One finger on a trackpad: SDL's 0..1 from the top left, and how hard it presses.
#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Finger {
    pub down: bool,
    pub x: f32,
    pub y: f32,
    pub pressure: f32,
}

#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Motion {
    /// Radians a second: pitch (X), yaw (Y), roll (Z). None: no gyro Core can read.
    pub gyro: Option<[f32; 3]>,
    /// Metres a second squared.
    pub accel: Option<[f32; 3]>,
    /// How many trackpads SDL lists (the Steam Controller two, the DualSense one).
    pub pads: u8,
    /// The first finger on each pad (the DualSense's second finger is its second entry).
    pub touch: [Finger; 2],
    /// Held in the hands (the 2026 Steam Controller's grip sensors); None when the pad can't tell.
    pub grip: Option<bool>,
}

impl Motion {
    pub fn has_gyro(&self) -> bool { self.gyro.is_some() }
}

/// SDL's sensor kinds (SDL_sensor.h).
pub const SDL_SENSOR_ACCEL: i32 = 1;
pub const SDL_SENSOR_GYRO: i32 = 2;
/// The 2026 Steam Controller's grip sensors as SDL gamepad buttons (misc5 left, misc6 right; SDL_gamepad.c's Triton mapping).
pub const GRIP_BITS: u64 = (1 << 24) | (1 << 25);

#[cfg(windows)]
pub use native::Reader;

#[cfg(windows)]
mod native {
    use super::{Finger, Motion, SDL_SENSOR_ACCEL, SDL_SENSOR_GYRO};
    use std::collections::HashMap;
    use std::ffi::c_void;
    use windows_sys::Win32::System::LibraryLoader::GetProcAddress;

    type HasSensor = unsafe extern "C" fn(*mut c_void, i32) -> bool;
    type SetSensor = unsafe extern "C" fn(*mut c_void, i32, bool) -> bool;
    type SensorData = unsafe extern "C" fn(*mut c_void, i32, *mut f32, i32) -> bool;
    type Touchpads = unsafe extern "C" fn(*mut c_void) -> i32;
    type Finger_ = unsafe extern "C" fn(*mut c_void, i32, i32, *mut bool, *mut f32, *mut f32, *mut f32) -> bool;

    /// SDL's calls, looked up once, and which pads have their sensors switched on.
    pub struct Reader {
        has: Option<HasSensor>,
        set: Option<SetSensor>,
        data: Option<SensorData>,
        pads: Option<Touchpads>,
        finger: Option<Finger_>,
        /// Per gamepad handle: (has gyro, has accel, sensors on now).
        known: HashMap<usize, (bool, bool, bool)>,
    }

    impl Reader {
        /// `library` is SDL3.dll's module handle (guide.rs loaded it).
        ///
        /// # Safety
        /// `library` must be the loaded SDL3 module, kept loaded for the life of the reader.
        pub unsafe fn new(library: windows_sys::Win32::Foundation::HMODULE) -> Self {
            macro_rules! sym {
                ($name:literal, $ty:ty) => {
                    GetProcAddress(library, concat!($name, "\0").as_ptr()).map(|address| std::mem::transmute::<unsafe extern "system" fn() -> isize, $ty>(address))
                };
            }
            let reader = Self {
                has: sym!("SDL_GamepadHasSensor", HasSensor),
                set: sym!("SDL_SetGamepadSensorEnabled", SetSensor),
                data: sym!("SDL_GetGamepadSensorData", SensorData),
                pads: sym!("SDL_GetNumGamepadTouchpads", Touchpads),
                finger: sym!("SDL_GetGamepadTouchpadFinger", Finger_),
                known: HashMap::new(),
            };
            crate::log::info(&format!("[core:gyro] SDL sensors {}, touchpads {}",
                if reader.has.is_some() && reader.set.is_some() && reader.data.is_some() { "readable" } else { "missing" },
                if reader.pads.is_some() && reader.finger.is_some() { "readable" } else { "missing" }));
            reader
        }

        /// One pad's gyro, accelerometer and trackpads. With `live` false its sensors are switched off and only the trackpads read.
        ///
        /// # Safety
        /// `handle` must be an open SDL gamepad, read on the thread that pumps SDL.
        pub unsafe fn read(&mut self, handle: *mut c_void, live: bool) -> Motion {
            let mut motion = Motion::default();
            if handle.is_null() { return motion; }
            let key = handle as usize;
            if let (Some(has), Some(set), Some(data)) = (self.has, self.set, self.data) {
                let entry = self.known.entry(key).or_insert_with(|| (has(handle, SDL_SENSOR_GYRO), has(handle, SDL_SENSOR_ACCEL), false));
                if entry.0 || entry.1 {
                    if live != entry.2 {
                        if entry.0 { set(handle, SDL_SENSOR_GYRO, live); }
                        if entry.1 { set(handle, SDL_SENSOR_ACCEL, live); }
                        entry.2 = live;
                        crate::log::info(&format!("[core:gyro] pad sensors {}", if live { "on" } else { "off" }));
                    }
                    if live {
                        let mut values = [0f32; 3];
                        if entry.0 && data(handle, SDL_SENSOR_GYRO, values.as_mut_ptr(), 3) && values.iter().all(|v| v.is_finite()) { motion.gyro = Some(values); }
                        let mut values = [0f32; 3];
                        if entry.1 && data(handle, SDL_SENSOR_ACCEL, values.as_mut_ptr(), 3) && values.iter().all(|v| v.is_finite()) { motion.accel = Some(values); }
                    }
                }
            }
            if let (Some(pads), Some(finger)) = (self.pads, self.finger) {
                let count = pads(handle).clamp(0, 2);
                motion.pads = count as u8;
                // The Steam Controller: one finger on each of two pads. The DualSense: two fingers on its one pad.
                let slots: [(i32, i32); 2] = if count >= 2 { [(0, 0), (1, 0)] } else { [(0, 0), (0, 1)] };
                if count > 0 {
                    for (slot, (pad, index)) in slots.iter().enumerate() {
                        let (mut down, mut x, mut y, mut pressure) = (false, 0f32, 0f32, 0f32);
                        if finger(handle, *pad, *index, &mut down, &mut x, &mut y, &mut pressure) {
                            motion.touch[slot] = Finger { down, x: x.clamp(0.0, 1.0), y: y.clamp(0.0, 1.0), pressure: pressure.clamp(0.0, 1.0) };
                        }
                    }
                }
            }
            motion
        }

        /// A pad closed: forget it (SDL may reuse the handle's address).
        pub fn forget(&mut self, handle: *mut c_void) { self.known.remove(&(handle as usize)); }
    }
}
