import { goto } from "$app/navigation";
import { toast } from "svelte-sonner";

import { type PlainMessageKey, t } from "#lib/i18n/index.ts";
import { currentPlatform } from "#lib/platform/os.ts";
import { pushFailures } from "./error-copy";
import { followHelperNotices, type HelperNotice, helperState } from "./helper";

const noticeToasts = {
	stopped: {
		message: pushFailures.relayStoppedUnverified,
		id: "push-helper-stopped",
	},
	outdated: {
		message: pushFailures.relayStoppedOutdated,
		id: "push-helper-outdated",
	},
	damaged: { message: pushFailures.relayStopped, id: "push-helper-damaged" },
	missing: {
		message: "settings.notifications.helper.missing",
		id: "push-helper-missing",
	},
} as const satisfies Record<
	HelperNotice,
	{ message: PlainMessageKey; id: string }
>;

export const PUSH_SETTING_ID = "push-notifications";
const PUSH_SETTING_HREF = `/settings/app#${PUSH_SETTING_ID}`;

export function watchHelperNotices(): () => void {
	switch (currentPlatform()) {
		case "ios":
			return followHelperNotices((notice) => {
				const { message, id } = noticeToasts[notice];
				toast.error(t(message), {
					id,
					action: {
						label: t(pushFailures.relayStoppedAction),
						onClick: () => void goto(PUSH_SETTING_HREF),
					},
				});
			});
		case "android":
		case "linux":
		case "macos":
		case "windows":
			return () => {};
	}
}

const SETUP_OFFERED_KEY = "push-helper-setup-offered";

/** Once per install on iOS, points a user without push at its setting. */
export function offerHelperSetup(): () => void {
	if (currentPlatform() !== "ios") return () => {};
	if (localStorage.getItem(SETUP_OFFERED_KEY) !== null) return () => {};
	let released = false;
	helperState()
		.then((state) => {
			if (released) return;
			localStorage.setItem(SETUP_OFFERED_KEY, "1");
			if (state !== "off" && state !== "notInstalled") return;
			toast.info(t("settings.notifications.helper.title"), {
				id: "push-helper-setup",
				description: t("settings.notifications.helper.off"),
				duration: 10_000,
				action: {
					label: t(pushFailures.relayStoppedAction),
					onClick: () => void goto(PUSH_SETTING_HREF),
				},
			});
		})
		.catch(() => {});
	return () => {
		released = true;
	};
}
