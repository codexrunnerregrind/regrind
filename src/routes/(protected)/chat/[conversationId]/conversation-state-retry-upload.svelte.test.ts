import { expect, it, vi } from "vitest";

const { getConversationMock, sendMessageMock } = vi.hoisted(() => ({
	getConversationMock: vi.fn(),
	sendMessageMock: vi.fn(),
}));

vi.mock("#lib/app-data/preferences.svelte.ts", () => ({
	getPreferences: () => Promise.resolve({ revealMessageRead: true }),
}));
vi.mock("#lib/api/messaging/conversations.ts", () => ({
	markConversationAsRead: vi.fn(() => Promise.resolve()),
}));
vi.mock("#lib/api/messaging/messages.ts", async (importOriginal) => ({
	...(await importOriginal<
		typeof import("#lib/api/messaging/messages.ts")
	>()),
	reactToMessage: vi.fn(),
	sendMessage: sendMessageMock,
}));
vi.mock("#lib/util/reconcile.ts", () => ({
	reconciler: { subscribe: () => vi.fn() },
}));
vi.mock("./messages", () => ({ getConversation: getConversationMock }));
vi.mock("#lib/ws.svelte.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("#lib/ws.svelte.ts")>()),
	ws: { on: () => Promise.resolve(vi.fn()) },
}));

vi.mock("#lib/entitlements/expiring-media-entitlement.ts", () => ({
	awaitEntitlementGrant: () => Promise.resolve(),
	withRegionGrant: async (
		attempt: (grant: { held: boolean }) => Promise<unknown>,
	) => {
		await attempt({ held: false }).catch(() => undefined);
		return await attempt({ held: true });
	},
}));

import { Drafts } from "#lib/chat/drafts.svelte.ts";
import { runningOn } from "#lib/test/platform.ts";
import { ConversationState } from "./conversation-state.svelte";

it("uploads a photo once when its send is retried under the grant", async () => {
	runningOn("windows");
	getConversationMock.mockResolvedValue({
		messages: [],
		profile: { profileId: 2, name: "Peer" },
		pageKey: null,
		lastReadTimestamp: null,
	});
	const photo = {
		type: "ExpiringImage" as const,
		body: { mediaId: 7, expiring: true as const },
	};
	sendMessageMock
		.mockRejectedValueOnce(new Error("refused"))
		.mockResolvedValue({ ...photo, messageId: "sent-1", timestamp: 1 });
	const upload = vi.fn(() => Promise.resolve(photo));
	const state = new ConversationState({
		conversationId: "1:2",
		ourProfileId: 1,
		conversations: {
			setActive: vi.fn(() => vi.fn()),
			getCachedConversation: vi.fn(() => undefined),
			setCachedConversation: vi.fn(),
			updatePreview: vi.fn(),
			markRead: vi.fn(),
			ensureLoaded: vi.fn(),
			drafts: new Drafts(),
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
		} as any,
	});
	await vi.waitFor(() => expect(state.profile).not.toBeNull());

	state.send([
		{
			outbound: upload,
			optimistic: {
				type: "ExpiringImage",
				body: { mediaId: 0, url: "", width: null, height: null },
			},
		},
	]);
	await vi.waitFor(() => expect(state.messages[0]?.status).toBe("sent"));

	expect(upload).toHaveBeenCalledTimes(1);
	expect(sendMessageMock).toHaveBeenCalledTimes(2);
	expect(sendMessageMock).toHaveBeenLastCalledWith(
		expect.objectContaining({ message: photo, overHttp: true }),
	);
	state.destroy();
});
