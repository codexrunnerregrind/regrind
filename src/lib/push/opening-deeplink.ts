import { invoke } from "@tauri-apps/api/core";

import { isIosPlatform } from "#lib/platform/os.ts";

const openedListeners = new Set<() => void>();
let openings = 0;

export function openingPushDeeplink(): boolean {
	return openings > 0;
}

// A tap that cold-started the app leaves its route for push.svelte.ts to take,
// or on iOS a helper tap for helper-taps.ts.
export async function pushDeeplinkAhead(): Promise<boolean> {
	if (openingPushDeeplink()) return true;
	if (typeof window !== "undefined" && window.__REGRIND_PUSH_ROUTE)
		return true;
	if (!isIosPlatform()) return false;
	return invoke<boolean>("push_deeplink_pending").catch(() => false);
}

export function onPushDeeplinkOpened(listener: () => void): () => void {
	openedListeners.add(listener);
	return () => openedListeners.delete(listener);
}

export function untilPushDeeplinkOpened({ ms }: { ms: number }): Promise<void> {
	return new Promise((resolve) => {
		const finish = () => {
			clearTimeout(timer);
			stop();
			resolve();
		};
		const stop = onPushDeeplinkOpened(finish);
		const timer = setTimeout(finish, ms);
	});
}

export async function whileOpeningPushDeeplink(
	open: () => Promise<void>,
): Promise<void> {
	openings += 1;
	try {
		await open();
	} finally {
		openings -= 1;
		if (openings === 0) for (const listener of openedListeners) listener();
	}
}
