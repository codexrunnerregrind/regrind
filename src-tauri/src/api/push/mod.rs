//! Fast Mode on iOS through the Open Grind Notifications helper. The rest of
//! upstream's push stack is replaced by ReGrind's own notifications.
mod error;
pub mod helper;
mod taps;

use serde::Serialize;

pub use error::PushError;

/// Tells the page a tapped helper notification left a chat to open.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PushSignal {
	pub deeplink_pending: bool,
}

#[tauri::command]
pub fn push_take_deeplink() -> Option<String> {
	taps::take_deeplink()
}

#[tauri::command]
pub fn push_deeplink_pending() -> bool {
	taps::deeplink_pending()
}

#[tauri::command]
pub fn push_watch(on_event: tauri::ipc::Channel<PushSignal>) {
	taps::watch(on_event);
}
