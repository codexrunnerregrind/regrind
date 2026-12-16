import { appLifecycle } from "#lib/api/app-lifecycle.svelte.ts";
import { sendMessage } from "#lib/api/messaging/messages.ts";
import { reachingProfile } from "#lib/grid/profile-reach.ts";

export function sendBeforeSuspending({
	message: outbound,
	...request
}: Parameters<typeof sendMessage>[0]): ReturnType<typeof sendMessage> {
	const send = async () => {
		const message =
			typeof outbound === "function" ? await outbound() : outbound;
		return await reachingProfile({
			profileId: request.toUserId,
			request: () => sendMessage({ ...request, message }),
		});
	};
	const sending = send();
	appLifecycle.finishBeforeSuspending(sending);
	return sending;
}
