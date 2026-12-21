use std::sync::Arc;

use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::oneshot;

use crate::api::oauth::{
	await_sign_in, close_windows, is_allowed_target, is_cancel_url, new_nonce,
	next_window_label, without_secrets, SignInWait, CANCELED,
};
use crate::error::AppError;
#[cfg(desktop)]
use crate::native_strings::NativeText;

use super::dialog::{authorize_url, is_redirect_url, result_from_redirect};
use super::AppleOauthBridge;

const WINDOW_LABEL_PREFIX: &str = "apple-oauth";
#[cfg(not(target_os = "ios"))]
const WINDOW_INNER_SIZE: (f64, f64) = (600.0, 720.0);
const HIDE_PASSKEYS: &str = "delete window.PublicKeyCredential;";

pub async fn fetch_authorization_code(
	app: &AppHandle,
	bridge: Arc<AppleOauthBridge>,
) -> Result<String, AppError> {
	close_windows(app, WINDOW_LABEL_PREFIX);
	let rx = bridge.begin()?;
	run_flow(app, &bridge, rx).await.inspect_err(|_| {
		bridge.abort();
	})
}

async fn run_flow(
	app: &AppHandle,
	bridge: &Arc<AppleOauthBridge>,
	rx: oneshot::Receiver<Result<String, String>>,
) -> Result<String, AppError> {
	let state = new_nonce();
	let label = next_window_label(WINDOW_LABEL_PREFIX);
	let bridge_for_nav = bridge.clone();
	let state_for_nav = state.clone();

	let builder = WebviewWindowBuilder::new(
		app,
		&label,
		WebviewUrl::External(authorize_url(&state)?),
	)
	.initialization_script(HIDE_PASSKEYS)
	.incognito(true)
	.general_autofill_enabled(false)
	.on_navigation(move |url| {
		if is_cancel_url(url) {
			bridge_for_nav.fulfill(Err(CANCELED.to_owned()));
			return false;
		}
		if !is_allowed_target(url) {
			tracing::warn!("[apple-oauth] refused {}", without_secrets(url));
			return false;
		}
		if !is_redirect_url(url) {
			tracing::debug!(
				"[apple-oauth] navigating {}",
				without_secrets(url)
			);
			return true;
		}
		bridge_for_nav.fulfill(result_from_redirect(url, &state_for_nav));
		false
	});

	// Apple's page has dark text and leaves its background to the browser
	#[cfg(target_os = "ios")]
	let builder = builder
		.user_agent(&crate::api::oauth::user_agent::iphone_safari())
		.initialization_script(crate::api::oauth::close_button_script())
		.background_color(tauri::window::Color(255, 255, 255, 255));

	#[cfg(not(target_os = "ios"))]
	let builder = builder.inner_size(WINDOW_INNER_SIZE.0, WINDOW_INNER_SIZE.1);

	#[cfg(desktop)]
	let builder = builder
		.user_agent(crate::api::oauth::user_agent::MAC_SAFARI)
		.title(
			crate::app_language::native_strings(app)
				.text(NativeText::AppleSignInTitle),
		);

	#[cfg(target_os = "android")]
	let builder = builder
		.background_color(tauri::window::Color(255, 255, 255, 255))
		.activity_name("AppleOauthActivity")
		.created_by_activity_name(
			crate::api::oauth::android::creator_activity(app),
		);

	#[cfg(target_os = "windows")]
	let builder =
		builder.data_directory(crate::api::oauth::oauth_data_dir(app, &state)?);

	let window = builder.build().map_err(|e| {
		AppError::Http(format!("failed to open sign-in window: {e}"))
	})?;

	let result = await_sign_in(SignInWait {
		window: &window,
		bridge,
		answer: rx,
	})
	.await;

	close_windows(app, WINDOW_LABEL_PREFIX);
	#[cfg(target_os = "android")]
	crate::api::oauth::android::dismiss::<super::Apple, _>(app).await;

	result.map_err(AppError::Auth)
}
