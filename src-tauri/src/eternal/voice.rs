//! Core 1.4.0, voice in Search (board T14Search): hold Y and speak. Windows' own speech recognition
//! (Windows.Media.SpeechRecognition, dictation) hears it; Core holds no key and sends nothing anywhere itself.
//! Windows may need its Online speech recognition switch (Settings › Privacy › Speech) for dictation; when it's
//! off, the page says so. Words arrive as they're heard ("words"), each finished phrase as "phrase", and "done"
//! once the session has ended.

use serde::Serialize;
use std::sync::{mpsc, Mutex};
use tauri::{AppHandle, Emitter};

pub(crate) const EVENT: &str = "core-voice";

#[derive(Serialize, Clone)]
pub struct Heard { kind: &'static str, text: String }

static STOP: Mutex<Option<mpsc::Sender<()>>> = Mutex::new(None);

fn tell(app: &AppHandle, kind: &'static str, text: impl Into<String>) {
    let _ = app.emit_to("main", EVENT, Heard { kind, text: text.into() });
}

/// Starts listening; the answer comes once Windows is listening (or says why it can't).
pub(crate) fn start(app: &AppHandle) -> Result<(), String> {
    stop();
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let (stop_tx, stop_rx) = mpsc::channel::<()>();
    let app = app.clone();
    std::thread::Builder::new().name("core-voice".into()).spawn(move || listen(app, ready_tx, stop_rx))
        .map_err(|_| "Voice isn't available".to_owned())?;
    let ready = ready_rx.recv_timeout(std::time::Duration::from_secs(8)).map_err(|_| {
        crate::log::warn("[core:jarvis] voice: Windows didn't start listening within 8 s");
        "Windows didn't start listening within 8 seconds. Is a microphone set as the default input?".to_owned()
    })?;
    if ready.is_ok() { *STOP.lock().unwrap_or_else(|e| e.into_inner()) = Some(stop_tx); }
    ready
}

/// Stops listening; the last words still arrive, then "done".
pub(crate) fn stop() {
    if let Some(stop) = STOP.lock().unwrap_or_else(|e| e.into_inner()).take() { let _ = stop.send(()); }
}

#[cfg(windows)]
fn listen(app: AppHandle, ready: mpsc::Sender<Result<(), String>>, stop: mpsc::Receiver<()>) {
    use windows::{
        Foundation::TypedEventHandler,
        Media::SpeechRecognition::{SpeechContinuousRecognitionResultGeneratedEventArgs, SpeechContinuousRecognitionSession,
            SpeechRecognitionHypothesisGeneratedEventArgs, SpeechRecognitionResultStatus, SpeechRecognizer},
        Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED},
    };
    unsafe { let _ = RoInitialize(RO_INIT_MULTITHREADED); }
    // Windows' own reasons, in words: 0x80045509 is the Online speech recognition switch.
    let why = |error: windows::core::Error| -> String {
        if error.code().0 as u32 == 0x8004_5509 {
            "Turn on Online speech recognition in Windows Settings › Privacy › Speech, then hold Y again".to_owned()
        } else if error.code().0 as u32 == 0x8007_0005 {
            "Windows isn't letting Core use the microphone (Settings › Privacy › Microphone)".to_owned()
        } else {
            format!("Windows couldn't listen ({}, code 0x{:08X})", error.message().to_string().trim(), error.code().0 as u32)
        }
    };
    let started = (|| -> Result<(SpeechRecognizer, SpeechContinuousRecognitionSession), String> {
        let recognizer = SpeechRecognizer::new().map_err(why)?;
        // No constraints: Windows' dictation grammar, any words.
        let compiled = recognizer.CompileConstraintsAsync().and_then(|op| op.join()).map_err(why)?;
        if compiled.Status().map_err(why)? != SpeechRecognitionResultStatus::Success {
            return Err("Windows couldn't prepare its dictation (is a speech language installed?)".into());
        }
        let words = app.clone();
        recognizer.HypothesisGenerated(&TypedEventHandler::<SpeechRecognizer, SpeechRecognitionHypothesisGeneratedEventArgs>::new(move |_, args| {
            if let Some(text) = args.as_ref().and_then(|args| args.Hypothesis().ok()).and_then(|hypothesis| hypothesis.Text().ok()) {
                tell(&words, "words", text.to_string());
            }
            Ok(())
        })).map_err(why)?;
        let session = recognizer.ContinuousRecognitionSession().map_err(why)?;
        let phrases = app.clone();
        session.ResultGenerated(&TypedEventHandler::<SpeechContinuousRecognitionSession, SpeechContinuousRecognitionResultGeneratedEventArgs>::new(move |_, args| {
            if let Some(text) = args.as_ref().and_then(|args| args.Result().ok()).and_then(|result| result.Text().ok()) {
                if !text.is_empty() { tell(&phrases, "phrase", text.to_string()); }
            }
            Ok(())
        })).map_err(why)?;
        session.StartAsync().and_then(|op| op.join()).map_err(why)?;
        Ok((recognizer, session))
    })();
    let (recognizer, session) = match started {
        Ok(started) => { let _ = ready.send(Ok(())); started }
        Err(message) => { crate::log::warn(&format!("[core:jarvis] voice: {message}")); let _ = ready.send(Err(message)); return; }
    };
    // Held at most a minute; letting go of Y stops it sooner.
    let _ = stop.recv_timeout(std::time::Duration::from_secs(60));
    let _ = session.StopAsync().and_then(|op| op.join());
    drop(session);
    drop(recognizer);
    tell(&app, "done", "");
}

#[cfg(not(windows))]
fn listen(_: AppHandle, ready: mpsc::Sender<Result<(), String>>, _: mpsc::Receiver<()>) {
    let _ = ready.send(Err("Voice needs Windows".into()));
}
