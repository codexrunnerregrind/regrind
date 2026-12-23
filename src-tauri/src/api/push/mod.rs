//! Fast Mode on iOS through the Open Grind Notifications helper. The rest of
//! upstream's push stack is replaced by ReGrind's own notifications.
mod error;
pub mod helper;
mod taps;
#[cfg(any(target_os = "ios", test))]
mod token_calls;

#[cfg(any(target_os = "ios", test))]
use relay_protocol::is_registrable_token;
use serde::Serialize;

pub use error::PushError;

#[cfg(any(target_os = "ios", test))]
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct PushToken {
	token: String,
	vendor_provided_identifier: String,
}

#[cfg(any(target_os = "ios", test))]
impl PushToken {
	fn of(token: &str) -> Result<Self, PushError> {
		let (identifier, _) = token
			.split_once(':')
			.filter(|_| is_registrable_token(token))
			.ok_or(PushError::MalformedToken)?;
		Ok(Self {
			token: token.to_owned(),
			vendor_provided_identifier: identifier.to_owned(),
		})
	}
}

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

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn a_token_that_is_not_a_grindr_registration_pair_is_malformed() {
		for token in [
			"",
			"APA91bHqR3xY0",
			":APA91bHqR3xY0",
			"fEJ0SZYSQm:",
			"fEJ0SZYS Qm:APA91b",
			"fEJ0SZYSQm:APA91b\n",
			"fEJ0SZYSQm:APA91bé",
		] {
			assert_eq!(
				PushToken::of(token),
				Err(PushError::MalformedToken),
				"{token:?} was accepted"
			);
		}
	}
}
