import { Channel, invoke } from "@tauri-apps/api/core";
import { goto } from "$app/navigation";
import z from "zod";

import { isIosPlatform } from "#lib/platform/os.ts";
import { routeForDeeplink } from "./deeplink";
import { whileOpeningPushDeeplink } from "./opening-deeplink";

const signalSchema = z.object({ deeplinkPending: z.boolean() });

function openPendingTap(): Promise<void> {
	return whileOpeningPushDeeplink(async () => {
		const deeplink = await invoke<string | null>(
			"push_take_deeplink",
		).catch(() => null);
		const route = deeplink === null ? null : routeForDeeplink(deeplink);
		if (!route) return;
		await goto(route).catch((error: unknown) => {
			console.error("Failed to open the tapped notification", error);
		});
	});
}

/** Opens the chat of a notification tapped in Open Grind Notifications. */
export function watchHelperTaps(): () => void {
	if (!isIosPlatform()) return () => {};
	let watching = true;
	const onEvent = new Channel<unknown>((signal) => {
		if (!watching) return;
		if (signalSchema.safeParse(signal).data?.deeplinkPending)
			void openPendingTap();
	});
	void invoke("push_watch", { onEvent })
		.then(openPendingTap)
		.catch((error: unknown) => {
			console.error("Failed to watch helper notification taps", error);
		});
	return () => {
		watching = false;
	};
}
