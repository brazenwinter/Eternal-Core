//! Core 2.5.0 (voice item 3, "never stuck, never cut off"): the microphone for one held request.
//!
//! The default recording device opens at the press (Windows' shared mode, asked for 16 kHz mono so Windows does the
//! conversion; the device's own format with Core's converter if Windows won't). Everything heard from the moment the
//! mic opens is kept (the pre-roll: words said while the panel still shows "One moment" are not lost), up to a hard cap
//! of 30 s. A level from his voice (RMS of the mic) goes to the panel about 15 times a second.
//!
//! Privacy (his rule): the samples live only in memory for the length of one request, are never written anywhere and
//! are wiped once recognised. Nothing here logs sound or words; callers log counts and times only.

/// The sample rate Core's own ears take.
pub const RATE: u32 = 16_000;
/// The hard cap of one request, in seconds.
pub const CAP_SECS: f32 = 30.0;
/// Kept after the release so the last word isn't cut.
pub const TAIL_MS: u64 = 300;
/// About 15 level readings a second.
pub const LEVEL_EVERY: usize = (RATE / 15) as usize;
/// Below this peak the mic sent nothing at all (a dead or muted device sends exact zeros, or nearly).
pub const DIGITAL_SILENCE: f32 = 0.000_5;

/// What one request keeps: every sample from the moment the mic opened, the ones from before "ready" too, up to the cap
/// (beyond it the oldest go, like a ring).
pub struct Take {
    samples: std::collections::VecDeque<f32>,
    max: usize,
    ready_at: Option<usize>,
    pushed: usize,
    peak: f32,
}

impl Take {
    pub fn new(max_secs: f32) -> Self {
        let max = (max_secs * RATE as f32) as usize;
        Self { samples: std::collections::VecDeque::with_capacity(max.min(RATE as usize * 8)), max, ready_at: None, pushed: 0, peak: 0.0 }
    }

    pub fn push(&mut self, chunk: &[f32]) {
        for &sample in chunk {
            let sample = if sample.is_finite() { sample.clamp(-1.0, 1.0) } else { 0.0 };
            if self.samples.len() == self.max { self.samples.pop_front(); }
            self.samples.push_back(sample);
            self.peak = self.peak.max(sample.abs());
        }
        self.pushed += chunk.len();
    }

    /// The moment the panel was told "ready": samples pushed before it stay part of the take.
    pub fn mark_ready(&mut self) { self.ready_at.get_or_insert(self.pushed); }

    /// How many samples came before "ready" (the pre-roll).
    pub fn before_ready(&self) -> usize { self.ready_at.unwrap_or(self.pushed) }

    pub fn len(&self) -> usize { self.samples.len() }
    pub fn is_empty(&self) -> bool { self.samples.is_empty() }
    pub fn secs(&self) -> f32 { self.pushed as f32 / RATE as f32 }
    pub fn peak(&self) -> f32 { self.peak }
    pub fn full(&self) -> bool { self.secs() >= CAP_SECS }

    /// 3.2.0 (dictation): a copy of what's held so far, to work out the words at a pause. The caller wipes it once used.
    pub fn snapshot(&self) -> Vec<f32> { self.samples.iter().copied().collect() }

    /// The samples, in order. The take is empty afterwards.
    pub fn into_samples(mut self) -> Vec<f32> { self.samples.drain(..).collect() }

    /// Forgets everything heard (a cancelled request).
    pub fn wipe(&mut self) {
        for sample in self.samples.iter_mut() { *sample = 0.0; }
        self.samples.clear();
    }
}

/// The level the panel draws: the RMS of the last ~66 ms on a 60 dB scale, 0..1.
pub fn level_of(rms: f32) -> f32 {
    if rms <= 0.0 || !rms.is_finite() { return 0.0; }
    ((20.0 * rms.log10() + 60.0) / 60.0).clamp(0.0, 1.0)
}

/// Turns the samples into level readings, one every `LEVEL_EVERY` samples.
#[derive(Default)]
pub struct Meter { sum: f64, count: usize }

impl Meter {
    pub fn push(&mut self, chunk: &[f32]) -> Vec<f32> {
        let mut out = Vec::new();
        for &sample in chunk {
            self.sum += f64::from(sample) * f64::from(sample);
            self.count += 1;
            if self.count == LEVEL_EVERY {
                out.push(level_of((self.sum / self.count as f64).sqrt() as f32));
                self.sum = 0.0;
                self.count = 0;
            }
        }
        out
    }
}

/// Very quiet input confuses the model's front end (sherpa-onnx's own note on the package): bring the loudest sample
/// up to about 0.7, never more than 20 times louder.
pub fn normalise(samples: &mut [f32]) {
    let peak = samples.iter().fold(0.0f32, |peak, sample| peak.max(sample.abs()));
    if peak <= DIGITAL_SILENCE || peak >= 0.5 { return; }
    let gain = (0.7 / peak).min(20.0);
    for sample in samples.iter_mut() { *sample = (*sample * gain).clamp(-1.0, 1.0); }
}

/// The device's own format to 16 kHz mono, for a device whose stream Windows won't convert: channels are averaged, then
/// each output sample is the mean of the input samples it covers (a box filter, which also keeps most aliasing out).
pub struct Converter { from: u32, channels: usize, step: f64, at: f64, sum: f64, count: u32 }

impl Converter {
    pub fn new(from: u32, channels: usize) -> Self {
        Self { from: from.max(1), channels: channels.max(1), step: f64::from(from.max(1)) / f64::from(RATE), at: 0.0, sum: 0.0, count: 0 }
    }

    pub fn rate(&self) -> u32 { self.from }

    /// Interleaved frames in, 16 kHz mono out (appended to `out`).
    pub fn push(&mut self, interleaved: &[f32], out: &mut Vec<f32>) {
        for frame in interleaved.chunks(self.channels) {
            let mono = frame.iter().sum::<f32>() / frame.len() as f32;
            self.sum += f64::from(mono);
            self.count += 1;
            self.at += 1.0;
            if self.at >= self.step {
                self.at -= self.step;
                out.push((self.sum / f64::from(self.count)) as f32);
                self.sum = 0.0;
                self.count = 0;
            }
        }
    }
}

/// Why the mic didn't open, in the contract's reasons.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenFailure { NoMic, Blocked, Other }

/// Windows' audio error codes, as the reason the panel shows.
pub fn open_failure(code: u32) -> OpenFailure {
    match code {
        // E_ACCESSDENIED: Settings › Privacy › Microphone keeps apps out.
        0x8007_0005 => OpenFailure::Blocked,
        // E_NOTFOUND / ERROR_NOT_FOUND (no default recording device), AUDCLNT_E_DEVICE_INVALIDATED (unplugged),
        // AUDCLNT_E_DEVICE_IN_USE (another app holds it exclusively), AUDCLNT_E_ENDPOINT_CREATE_FAILED.
        0x8007_0490 | 0x8889_0004 | 0x8889_000A | 0x8889_000F => OpenFailure::NoMic,
        _ => OpenFailure::Other,
    }
}

#[cfg(windows)]
pub mod platform {
    use super::{open_failure, Converter, OpenFailure, RATE};
    use windows::core::{GUID, PWSTR};
    use windows::Win32::Foundation::PROPERTYKEY;
    use windows::Win32::Media::Audio::{eCapture, eConsole, IAudioCaptureClient, IAudioClient, IMMDevice, IMMDeviceEnumerator,
        MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
        AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, WAVEFORMATEX, WAVEFORMATEXTENSIBLE};
    use windows::Win32::System::Com::StructuredStorage::{PropVariantClear, PropVariantToStringAlloc};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED, STGM_READ};

    const FRIENDLY_NAME: PROPERTYKEY = PROPERTYKEY { fmtid: GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0), pid: 14 };
    const WAVE_FORMAT_PCM: u16 = 1;
    const WAVE_FORMAT_IEEE_FLOAT: u16 = 3;
    const WAVE_FORMAT_EXTENSIBLE: u16 = 0xFFFE;
    const SUBTYPE_PCM: GUID = GUID::from_u128(0x00000001_0000_0010_8000_00aa00389b71);
    const SUBTYPE_FLOAT: GUID = GUID::from_u128(0x00000003_0000_0010_8000_00aa00389b71);
    /// 200 ms of buffer, in 100 ns units.
    const BUFFER: i64 = 2_000_000;

    /// COM on this thread for as long as it's held.
    pub struct Com(bool);
    impl Com {
        pub fn join() -> Self { Self(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok()) }
    }
    impl Drop for Com {
        fn drop(&mut self) { if self.0 { unsafe { CoUninitialize() }; } }
    }

    #[derive(Clone, Copy)]
    enum Sample { F32, I16, I32 }

    /// An open mic. Lives on the thread that opened it.
    pub struct Mic {
        client: IAudioClient,
        capture: IAudioCaptureClient,
        sample: Sample,
        channels: usize,
        /// None: Windows converts to 16 kHz mono itself.
        converter: Option<Converter>,
        pub name: Option<String>,
        scratch: Vec<f32>,
    }

    pub struct Failure { pub reason: OpenFailure, pub code: u32 }

    fn fail(error: windows::core::Error) -> Failure {
        let code = error.code().0 as u32;
        Failure { reason: open_failure(code), code }
    }

    fn take_string(value: PWSTR) -> Option<String> {
        if value.is_null() { return None; }
        let text = unsafe { value.to_string() }.ok();
        unsafe { CoTaskMemFree(Some(value.0 as *const _)) };
        text.filter(|text| !text.trim().is_empty())
    }

    fn friendly_name(device: &IMMDevice) -> Option<String> {
        unsafe {
            let store = device.OpenPropertyStore(STGM_READ).ok()?;
            let mut value = store.GetValue(&FRIENDLY_NAME).ok()?;
            let name = PropVariantToStringAlloc(&value).ok().and_then(take_string);
            let _ = PropVariantClear(&mut value);
            name
        }
    }

    /// Opens the default recording device (Windows' console default, the one mic.rs switches) and starts it.
    pub fn open() -> Result<Mic, Failure> { open_on(None) }

    /// Core 3.2.0: opens a given recording device by its Windows id (the Microphones page's level, the silence check on a
    /// clip-on's receiver), or the default with None.
    pub fn open_on(id: Option<&str>) -> Result<Mic, Failure> {
        unsafe {
            let list: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(fail)?;
            let device = match id {
                Some(id) if !id.is_empty() && id.len() <= 1024 && !id.contains('\0') => {
                    let wide: Vec<u16> = id.encode_utf16().chain([0]).collect();
                    list.GetDevice(windows::core::PCWSTR(wide.as_ptr())).map_err(fail)?
                }
                Some(_) => return Err(Failure { reason: OpenFailure::NoMic, code: 0x8007_0490 }),
                None => list.GetDefaultAudioEndpoint(eCapture, eConsole).map_err(fail)?,
            };
            let name = friendly_name(&device);
            // First choice: 16 kHz mono floats, converted by Windows (its own resampler is better than a box filter).
            let wanted = WAVEFORMATEX {
                wFormatTag: WAVE_FORMAT_IEEE_FLOAT,
                nChannels: 1,
                nSamplesPerSec: RATE,
                nAvgBytesPerSec: RATE * 4,
                nBlockAlign: 4,
                wBitsPerSample: 32,
                cbSize: 0,
            };
            let client: IAudioClient = device.Activate(CLSCTX_ALL, None).map_err(fail)?;
            let converted = client.Initialize(AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, BUFFER, 0, &wanted, None);
            let (client, sample, channels, converter) = match converted {
                Ok(()) => (client, Sample::F32, 1, None),
                Err(first) => {
                    // A refusal for privacy or a missing device won't change with another format.
                    if open_failure(first.code().0 as u32) != OpenFailure::Other { return Err(fail(first)); }
                    crate::log::info(&format!("[core:voice] the mic wouldn't convert to 16 kHz (0x{:08X}); using its own format", first.code().0 as u32));
                    let client: IAudioClient = device.Activate(CLSCTX_ALL, None).map_err(fail)?;
                    let mix = client.GetMixFormat().map_err(fail)?;
                    let format = *mix;
                    let tag = if format.wFormatTag == WAVE_FORMAT_EXTENSIBLE && format.cbSize >= 22 {
                        let extensible = *(mix as *const WAVEFORMATEXTENSIBLE);
                        let sub = extensible.SubFormat;
                        if sub == SUBTYPE_FLOAT { WAVE_FORMAT_IEEE_FLOAT } else if sub == SUBTYPE_PCM { WAVE_FORMAT_PCM } else { 0 }
                    } else { format.wFormatTag };
                    let sample = match (tag, format.wBitsPerSample) {
                        (WAVE_FORMAT_IEEE_FLOAT, 32) => Some(Sample::F32),
                        (WAVE_FORMAT_PCM, 16) => Some(Sample::I16),
                        (WAVE_FORMAT_PCM, 32) => Some(Sample::I32),
                        _ => None,
                    };
                    let result = match sample {
                        Some(_) => client.Initialize(AUDCLNT_SHAREMODE_SHARED, 0, BUFFER, 0, mix, None),
                        None => Err(windows::core::Error::from_hresult(windows::core::HRESULT(0x8889_0008u32 as i32))),
                    };
                    CoTaskMemFree(Some(mix as *const _));
                    result.map_err(fail)?;
                    let channels = usize::from(format.nChannels.max(1));
                    (client, sample.unwrap_or(Sample::F32), channels, Some(Converter::new(format.nSamplesPerSec, channels)))
                }
            };
            let capture: IAudioCaptureClient = client.GetService().map_err(fail)?;
            client.Start().map_err(fail)?;
            Ok(Mic { client, capture, sample, channels, converter, name, scratch: Vec::new() })
        }
    }

    impl Mic {
        /// Moves every packet waiting into `out` as 16 kHz mono. An error means the device went away.
        pub fn read(&mut self, out: &mut Vec<f32>) -> Result<(), u32> {
            unsafe {
                loop {
                    let waiting = self.capture.GetNextPacketSize().map_err(|error| error.code().0 as u32)?;
                    if waiting == 0 { return Ok(()); }
                    let mut data: *mut u8 = std::ptr::null_mut();
                    let mut frames = 0u32;
                    let mut flags = 0u32;
                    self.capture.GetBuffer(&mut data, &mut frames, &mut flags, None, None).map_err(|error| error.code().0 as u32)?;
                    let count = frames as usize * self.channels;
                    self.scratch.clear();
                    if flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0 || data.is_null() {
                        self.scratch.resize(count, 0.0);
                    } else {
                        match self.sample {
                            Sample::F32 => self.scratch.extend_from_slice(std::slice::from_raw_parts(data as *const f32, count)),
                            Sample::I16 => self.scratch.extend(std::slice::from_raw_parts(data as *const i16, count).iter().map(|&s| f32::from(s) / 32_768.0)),
                            Sample::I32 => self.scratch.extend(std::slice::from_raw_parts(data as *const i32, count).iter().map(|&s| s as f32 / 2_147_483_648.0)),
                        }
                    }
                    self.capture.ReleaseBuffer(frames).map_err(|error| error.code().0 as u32)?;
                    match self.converter.as_mut() {
                        Some(converter) => converter.push(&self.scratch, out),
                        None => out.extend_from_slice(&self.scratch),
                    }
                    for sample in self.scratch.iter_mut() { *sample = 0.0; }
                }
            }
        }

        pub fn converted_by_windows(&self) -> bool { self.converter.is_none() }
    }

    impl Drop for Mic {
        fn drop(&mut self) { unsafe { let _ = self.client.Stop(); } }
    }
}

#[cfg(not(windows))]
pub mod platform {
    use super::OpenFailure;
    pub struct Com;
    impl Com { pub fn join() -> Self { Self } }
    pub struct Failure { pub reason: OpenFailure, pub code: u32 }
    pub struct Mic { pub name: Option<String> }
    pub fn open() -> Result<Mic, Failure> { Err(Failure { reason: OpenFailure::NoMic, code: 0 }) }
    pub fn open_on(_: Option<&str>) -> Result<Mic, Failure> { Err(Failure { reason: OpenFailure::NoMic, code: 0 }) }
    impl Mic {
        pub fn read(&mut self, _: &mut Vec<f32>) -> Result<(), u32> { Err(0) }
        pub fn converted_by_windows(&self) -> bool { true }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pre_roll_keeps_samples_from_before_ready() {
        let mut take = Take::new(CAP_SECS);
        take.push(&[0.1; 800]); // said while the panel still showed "One moment"
        take.mark_ready();
        take.push(&[0.2; 1600]);
        assert_eq!(take.before_ready(), 800);
        let samples = take.into_samples();
        assert_eq!(samples.len(), 2400);
        assert!((samples[0] - 0.1).abs() < 1e-6, "the first word is kept");
        assert!((samples[2399] - 0.2).abs() < 1e-6);
    }

    #[test]
    fn the_take_stops_growing_at_the_cap() {
        let mut take = Take::new(1.0);
        take.push(&vec![0.0; RATE as usize]);
        take.push(&[0.5; 10]);
        assert_eq!(take.len(), RATE as usize, "never more than the cap is held");
        assert!(take.secs() > 1.0);
        assert!(Take::new(CAP_SECS).max == (30 * RATE) as usize);
    }

    #[test]
    fn full_after_thirty_seconds() {
        let mut take = Take::new(CAP_SECS);
        take.push(&vec![0.0; (29 * RATE) as usize]);
        assert!(!take.full());
        take.push(&vec![0.0; RATE as usize]);
        assert!(take.full());
    }

    #[test]
    fn wipe_forgets_everything() {
        let mut take = Take::new(CAP_SECS);
        take.push(&[0.3; 100]);
        take.wipe();
        assert!(take.is_empty());
    }

    #[test]
    fn meter_gives_about_fifteen_levels_a_second() {
        let mut meter = Meter::default();
        let levels = meter.push(&vec![0.1; RATE as usize]);
        assert_eq!(levels.len(), 15);
        assert!(levels.iter().all(|&level| level > 0.5 && level < 0.75));
        assert_eq!(level_of(0.0), 0.0);
        assert_eq!(level_of(1.0), 1.0);
        assert_eq!(level_of(0.0001), 0.0);
    }

    #[test]
    fn quiet_speech_is_brought_up_but_never_past_twenty_times() {
        let mut quiet = vec![0.05, -0.02, 0.01];
        normalise(&mut quiet);
        assert!((quiet[0] - 0.7).abs() < 1e-4);
        let mut faint = vec![0.001, -0.001];
        normalise(&mut faint);
        assert!((faint[0] - 0.02).abs() < 1e-5);
        let mut loud = vec![0.8, -0.1];
        normalise(&mut loud);
        assert_eq!(loud, vec![0.8, -0.1]);
    }

    #[test]
    fn converter_takes_48k_stereo_to_16k_mono() {
        let mut converter = Converter::new(48_000, 2);
        let mut out = Vec::new();
        let frames: Vec<f32> = (0..48_000).flat_map(|_| [0.25f32, 0.75]).collect();
        converter.push(&frames, &mut out);
        assert_eq!(out.len(), 16_000);
        assert!(out.iter().all(|&sample| (sample - 0.5).abs() < 1e-5));
        let mut odd = Converter::new(44_100, 1);
        let mut out = Vec::new();
        odd.push(&vec![0.1; 44_100], &mut out);
        assert!((out.len() as i64 - 16_000).abs() <= 1);
    }

    #[test]
    fn windows_codes_map_to_reasons() {
        assert_eq!(open_failure(0x8007_0005), OpenFailure::Blocked);
        assert_eq!(open_failure(0x8007_0490), OpenFailure::NoMic);
        assert_eq!(open_failure(0x8889_0004), OpenFailure::NoMic);
        assert_eq!(open_failure(0x8000_4005), OpenFailure::Other);
    }
}
