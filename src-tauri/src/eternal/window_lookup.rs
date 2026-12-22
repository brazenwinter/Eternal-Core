//! Finds Core's main window. `get_webview_window("main")` stops working once another webview (Discord's page)
//! is added to the main window: Tauri then no longer counts it as a webview window (tauri 2's
//! `Window::is_webview_window` asks that every webview in it carries the window's own label), and
//! `webview_windows()` leaves it out for the same reason. The window itself and its page are still there.
use tauri::{AppHandle, Manager, Runtime, Webview, Window};

/// Core's main window (its handle, size, place, focus; it can `emit`), whatever other webviews it holds.
pub fn main_window<R: Runtime>(app: &AppHandle<R>) -> Option<Window<R>> {
    app.get_window("main")
}

/// Core's own page inside the main window (to run script on it or read its address).
pub fn main_page<R: Runtime>(app: &AppHandle<R>) -> Option<Webview<R>> {
    app.get_webview("main")
}
