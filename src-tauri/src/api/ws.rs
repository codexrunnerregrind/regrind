use std::time::Duration;

use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::broadcast::error::RecvError;
use tokio::time::timeout;

use crate::api::session_recovery::{
	report_refresh_failure, SessionErrorPayload,
};
use crate::error::{AppError, BanInfo};
use crate::state::AppState;
use crate::storage::ProfileId;

/// Whether this account is the one the frontend is showing.
///
/// Every signed-in account keeps a client, so several of these tasks run at
/// once. Only the active account may emit: a background account going idle
/// drops its websocket, and an unguarded emit would tell the UI it had been
/// disconnected while the account it is showing is connected.
fn is_active(app: &AppHandle, profile_id: ProfileId) -> bool {
	app.state::<AppState>().active_id() == Some(profile_id)
}

/// Starts the tasks that carry one account's realtime and auth events to the
/// frontend. The handles are owned by the account, and aborted with it.
pub fn spawn_ws_tasks(
	app: &AppHandle,
	profile_id: ProfileId,
	client: &grindr::GrindrClient,
) -> Vec<JoinHandle<()>> {
	let mut tasks = Vec::new();

	{
		let app = app.clone();
		let mut rx = client.ws_receiver();
		tasks.push(tauri::async_runtime::spawn(async move {
			loop {
				match rx.recv().await {
					Ok(event) => {
						if !is_active(&app, profile_id) {
							continue;
						}
						let safe_type = event.event_type.replace('.', "_");
						app.emit(
							&format!("grindr:{safe_type}"),
							&event.payload,
						)
						.ok();
					}
					Err(RecvError::Lagged(skipped)) => {
						if is_active(&app, profile_id) {
							app.emit("ws:events-dropped", skipped).ok();
						}
					}
					Err(RecvError::Closed) => break,
				}
			}
		}));
	}

	{
		let app = app.clone();
		let mut rx = client.connection_state();
		tasks.push(tauri::async_runtime::spawn(async move {
			if is_active(&app, profile_id) {
				emit_ws_state(&app, &rx.borrow().clone());
			}
			loop {
				if rx.changed().await.is_err() {
					break;
				}
				let state = rx.borrow().clone();
				if is_active(&app, profile_id) {
					emit_ws_state(&app, &state);
				}
			}
		}));
	}

	{
		let app = app.clone();
		let mut rx = client.auth_event_receiver();
		tasks.push(tauri::async_runtime::spawn(async move {
			loop {
				let event = match rx.recv().await {
					Ok(event) => event,
					// Terminal auth events clear the session before they are
					// sent, so nothing follows one and a lag can never evict it.
					Err(RecvError::Lagged(_)) => continue,
					Err(RecvError::Closed) => break,
				};
				if !is_active(&app, profile_id) {
					continue;
				}
				match event {
					grindr::AuthEvent::SignedOut => {
						app.emit(
							"auth:session-error",
							SessionErrorPayload {
								message: "Session expired".to_owned(),
								unauthorized: true,
								kind: "Unauthorized".to_owned(),
								attempts: 0,
								transient: false,
								profile_id: Some(profile_id),
							},
						)
						.ok();
					}
					grindr::AuthEvent::RefreshFailed {
						message, kind, ..
					} => {
						report_refresh_failure(
							&app,
							message,
							kind.is_transient(),
							Some(profile_id),
						);
					}
					grindr::AuthEvent::RefreshRecovered => {
						app.emit("auth:session-ok", ()).ok();
					}
					grindr::AuthEvent::Banned(info) => {
						app.emit("auth:banned", BanInfo::from(info)).ok();
					}
					_ => {}
				}
			}
		}));
	}

	tasks
}

fn emit_ws_state(app: &AppHandle, state: &grindr::WsConnectionState) {
	match state {
		grindr::WsConnectionState::Connected => {
			app.emit("ws:connected", ()).ok()
		}
		grindr::WsConnectionState::Disconnected => {
			app.emit("ws:disconnected", ()).ok()
		}
	};
}

#[tauri::command]
pub async fn ws_connect(
	state: tauri::State<'_, AppState>,
) -> Result<(), AppError> {
	state.client()?.connect().await;
	Ok(())
}

const RECONNECT_STEP_TIMEOUT: Duration = Duration::from_secs(3);

pub async fn wait_until_disconnected(
	states: &mut tokio::sync::watch::Receiver<grindr::WsConnectionState>,
) -> bool {
	timeout(
		RECONNECT_STEP_TIMEOUT,
		states.wait_for(|state| {
			*state == grindr::WsConnectionState::Disconnected
		}),
	)
	.await
	.is_ok()
}

#[tauri::command]
pub async fn ws_send(
	state: tauri::State<'_, AppState>,
	command: grindr::WsCommand,
) -> Result<(), AppError> {
	let client = state.client()?;

	// The ws task holds the command receiver while it backs off, so a send only
	// errors once the client is gone: without this gate a command sent while
	// the socket is down buffers and lands on the next reconnect.
	if *client.connection_state().borrow()
		!= grindr::WsConnectionState::Connected
	{
		return Err(AppError::Http("WS not connected".to_owned()));
	}

	// `try_send`, so a backed-up buffer fails instead of parking the caller.
	client
		.ws_sender()
		.try_send(command)
		.map_err(|e| AppError::Http(format!("WS send failed: {e}")))
}

#[cfg(test)]
mod tests {
	use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};

	use super::*;

	fn app_with_a_disconnected_client(
		session: Option<grindr::Session>,
	) -> tauri::App<MockRuntime> {
		let client =
			grindr::GrindrClient::new(grindr::DeviceInfo::generate(), session)
				.expect("client");
		let state = AppState::default();
		// A client with no session, which is what a sign-in talks through.
		state.set_pending(Some(client));

		mock_builder()
			.manage(state)
			.build(mock_context(noop_assets()))
			.expect("mock app")
	}

	#[tokio::test]
	async fn a_command_sent_while_disconnected_fails_without_queueing() {
		let app = app_with_a_disconnected_client(None);
		let sender = app.state::<AppState>().client().unwrap().ws_sender();
		let free_before = sender.capacity();

		let result = ws_send(
			app.state::<AppState>(),
			grindr::WsCommand {
				r#type: "chat.v1.message.send".to_owned(),
				ref_id: "ref-1".to_owned(),
				payload: serde_json::json!({}),
			},
		)
		.await;

		assert!(matches!(result, Err(AppError::Http(_))));
		assert_eq!(sender.capacity(), free_before);
	}
}
