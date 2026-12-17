package org.regrind.appleoauth

import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.regrind.AppleOauthActivity

@TauriPlugin
class AppleOauthPlugin(private val activity: Activity) : Plugin(activity) {

	@Command
	fun dismiss(invoke: Invoke) {
		AppleOauthActivity.dismiss()
		invoke.resolve(JSObject())
	}

	@Command
	fun clearProfile(invoke: Invoke) {
		AppleOauthActivity.clearIsolatedProfile()
		invoke.resolve(JSObject())
	}
}
