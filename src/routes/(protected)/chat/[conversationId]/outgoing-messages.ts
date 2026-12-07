import { appLifecycle } from "#lib/api/app-lifecycle.svelte.ts";
import { sendMessage } from "#lib/api/messaging/messages.ts";

export function sendBeforeSuspending(
	request: Parameters<typeof sendMessage>[0],
): ReturnType<typeof sendMessage> {
	const sending = sendMessage(request);
	appLifecycle.finishBeforeSuspending(sending);
	return sending;
}
