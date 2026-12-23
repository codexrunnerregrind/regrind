import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getConversationMock, sendMessageMock, toastMock, showErrorToastMock } =
	vi.hoisted(() => ({
		getConversationMock: vi.fn(),
		sendMessageMock: vi.fn(),
		toastMock: { error: vi.fn() },
		showErrorToastMock: vi.fn(),
	}));

vi.mock("svelte-sonner", () => ({ toast: toastMock }));
vi.mock("#lib/api/error-toast.ts", () => ({
	showErrorToast: showErrorToastMock,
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

import { ApiError, ProfileOutOfReachError } from "#lib/api/api-error.ts";
import { reactToMessage } from "#lib/api/messaging/messages.ts";
import { Drafts } from "#lib/chat/drafts.svelte.ts";
import { runningOn } from "#lib/test/platform.ts";
import type {
	Message,
	MessageDraft,
	OutboundMessage,
} from "#lib/model/messaging/messages.ts";
import { ConversationState } from "./conversation-state.svelte";

const CONVERSATION_ID = "1:2";
const OUR_ID = 1;
const PEER_ID = 2;

beforeEach(() => {
	runningOn("windows");
});

const profile = {
	distance: null,
	mediaHash: null,
	name: "Peer",
	onlineUntil: null,
	profileId: PEER_ID,
	showDistance: false,
};

const flush = () => new Promise((r) => setTimeout(r, 0));
const updatePreviewMock = vi.fn();

const delivered = (messageId: string, timestamp: number) => ({
	messageId,
	conversationId: CONVERSATION_ID,
	senderId: PEER_ID,
	timestamp,
	type: "Text" as const,
	body: { text: messageId },
	unsent: false,
	reactions: [],
	replyToMessage: null,
});

function outbound(type: string, body: unknown): MessageDraft {
	const message = { type, body } as unknown as Message;
	return {
		outbound: message as unknown as OutboundMessage,
		optimistic: message,
	};
}

function create() {
	return new ConversationState({
		conversationId: CONVERSATION_ID,
		ourProfileId: OUR_ID,
		conversations: {
			setActive: vi.fn(() => vi.fn()),
			getCachedConversation: vi.fn(() => undefined),
			setCachedConversation: vi.fn(),
			updatePreview: updatePreviewMock,
			markRead: vi.fn(),
			ensureLoaded: vi.fn(),
			remove: vi.fn(() => ({ revert: vi.fn() })),
			drafts: new Drafts(),
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
		} as any,
	});
}

const rejectionWithBody = ({
	status,
	body,
}: {
	status: number;
	body: unknown;
}) =>
	new ApiError({
		message: `API request failed with status ${status}`,
		request: { method: "POST", path: "/v4/chat/message/send" },
		response: { status, body: JSON.stringify(body) },
	});

const entitlementLimit = () =>
	rejectionWithBody({
		status: 402,
		body: {
			type: "urn:gr:err:entitlement_limit",
			title: "User has reached their entitlement limits",
			status: 402,
		},
	});

const expiringPhoto = () =>
	outbound("ExpiringImage", { mediaId: 910_002, expiring: true });

describe("ConversationState send failures", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		getConversationMock.mockResolvedValue({
			messages: [],
			profile,
			pageKey: null,
			lastReadTimestamp: null,
		});
		vi.spyOn(console, "error").mockImplementation(() => {});
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("keeps the rejected send's error on the message so it can be copied", async () => {
		const rejection = rejectionWithBody({
			status: 403,
			body: { type: "urn:gr:err:unauthorized_action" },
		});
		sendMessageMock.mockRejectedValue(rejection);

		const state = create();
		await flush();
		state.send([outbound("Text", { text: "a" })]);
		await flush();

		expect(state.messages[0]?.status).toBe("error");
		expect(state.messages[0]?.sendError).toBe(rejection);
		expect(console.error).toHaveBeenCalledWith(
			"Failed to send message (urn:gr:err:unauthorized_action)",
			rejection,
		);
	});

	it("explains with a toast when a message can't reach a distant profile", async () => {
		const outOfReach = new ProfileOutOfReachError(
			rejectionWithBody({
				status: 403,
				body: { type: "urn:gr:err:unauthorized_action" },
			}),
		);
		sendMessageMock.mockRejectedValue(outOfReach);

		const state = create();
		await flush();
		state.send([outbound("Text", { text: "a" })]);
		await flush();

		expect(state.messages[0]?.status).toBe("error");
		expect(showErrorToastMock).toHaveBeenCalledExactlyOnceWith({
			error: outOfReach,
			id: "chat-out-of-reach",
		});
	});

	it("warns when the day's expiring photos are used up", async () => {
		sendMessageMock.mockRejectedValue(entitlementLimit());

		const state = create();
		await flush();
		state.send([expiringPhoto(), expiringPhoto()]);
		await flush();

		expect(toastMock.error).toHaveBeenCalledWith(
			"Daily expiring photo limit reached, sending more now requires Grindr subscription",
			{ id: "expiring-photo-limit" },
		);
		expect(state.messages.every((m) => m.status === "error")).toBe(true);
	});

	it("warns about the limit for a photo that uploads as it sends", async () => {
		sendMessageMock.mockRejectedValue(entitlementLimit());
		const { outbound: photo, optimistic } = expiringPhoto();

		const state = create();
		await flush();
		state.send([
			{
				outbound: () => Promise.resolve(photo as OutboundMessage),
				optimistic,
			},
		]);
		await flush();

		expect(toastMock.error).toHaveBeenCalledWith(
			"Daily expiring photo limit reached, sending more now requires Grindr subscription",
			{ id: "expiring-photo-limit" },
		);
	});

	it("keeps the last delivered message as the preview when the newest failed one is deleted", async () => {
		getConversationMock.mockResolvedValue({
			messages: [delivered("server-1", 500)],
			profile,
			pageKey: null,
			lastReadTimestamp: null,
		});
		sendMessageMock.mockRejectedValue(new Error("offline"));

		const state = create();
		await flush();
		state.send([outbound("Text", { text: "older" })]);
		state.send([outbound("Text", { text: "newer" })]);
		await flush();
		expect(updatePreviewMock).toHaveBeenLastCalledWith({
			conversationId: CONVERSATION_ID,
			preview: expect.objectContaining({
				type: "Text",
				text: "server-1",
			}),
			timestamp: 500,
		});

		updatePreviewMock.mockClear();
		state.remove(state.messages[0]!.messageId);

		expect(updatePreviewMock).not.toHaveBeenCalled();
	});

	it("moves the preview on when the delivered message under a failed one is deleted", async () => {
		getConversationMock.mockResolvedValue({
			messages: [delivered("server-2", 600), delivered("server-1", 500)],
			profile,
			pageKey: null,
			lastReadTimestamp: null,
		});
		sendMessageMock.mockRejectedValue(new Error("offline"));

		const state = create();
		await flush();
		state.send([outbound("Text", { text: "failed" })]);
		await flush();
		state.remove("server-2");

		expect(updatePreviewMock).toHaveBeenLastCalledWith({
			conversationId: CONVERSATION_ID,
			preview: expect.objectContaining({ text: "server-1" }),
			timestamp: 500,
		});
	});

	it("keeps a newer pending message as the preview when an older send fails", async () => {
		let rejectOlder!: (error: Error) => void;
		sendMessageMock
			.mockReturnValueOnce(
				new Promise((_, reject) => {
					rejectOlder = reject;
				}),
			)
			.mockReturnValueOnce(new Promise(() => {}));

		const state = create();
		await flush();
		state.send([outbound("Text", { text: "older" })]);
		state.send([outbound("Text", { text: "newer" })]);
		rejectOlder(new Error("offline"));
		await flush();

		expect(updatePreviewMock).toHaveBeenLastCalledWith({
			conversationId: CONVERSATION_ID,
			preview: expect.objectContaining({ text: "newer" }),
			timestamp: expect.any(Number),
		});
	});

	it("keeps a failed message out of the preview when a refresh brings new messages", async () => {
		getConversationMock.mockResolvedValue({
			messages: [delivered("server-1", 500)],
			profile,
			pageKey: null,
			lastReadTimestamp: null,
		});
		sendMessageMock.mockRejectedValue(new Error("offline"));

		const state = create();
		await flush();
		state.send([outbound("Text", { text: "failed" })]);
		await flush();

		getConversationMock.mockResolvedValue({
			messages: [delivered("server-2", 600), delivered("server-1", 500)],
			profile,
			pageKey: null,
			lastReadTimestamp: null,
		});
		await state.refresh();

		expect(state.messages[0]?.status).toBe("error");
		expect(updatePreviewMock).toHaveBeenLastCalledWith({
			conversationId: CONVERSATION_ID,
			preview: expect.objectContaining({ text: "server-2" }),
			timestamp: 600,
		});
	});

	it("keeps a failed message out of the preview when an older-stamped send lands under it", async () => {
		const clock = vi.spyOn(Date, "now");
		sendMessageMock
			.mockRejectedValueOnce(new Error("offline"))
			.mockResolvedValueOnce({ messageId: "server-1", timestamp: 900 });

		const state = create();
		await flush();
		clock.mockReturnValue(1000);
		state.send([outbound("Text", { text: "failed" })]);
		await flush();
		clock.mockReturnValue(2000);
		state.send([outbound("Text", { text: "landed" })]);
		await flush();

		expect(state.messages.map((m) => m.status)).toEqual(["error", "sent"]);
		expect(updatePreviewMock).toHaveBeenLastCalledWith({
			conversationId: CONVERSATION_ID,
			preview: expect.objectContaining({ text: "landed" }),
			timestamp: 900,
		});
	});

	it("keeps quiet when another message type hits the same limit", async () => {
		sendMessageMock.mockRejectedValue(entitlementLimit());

		const state = create();
		await flush();
		state.send([outbound("Text", { text: "a" })]);
		await flush();

		expect(toastMock.error).not.toHaveBeenCalled();
	});

	it("keeps quiet when an expiring photo fails for another reason", async () => {
		sendMessageMock.mockRejectedValue(new Error("offline"));

		const state = create();
		await flush();
		state.send([expiringPhoto()]);
		await flush();

		expect(toastMock.error).not.toHaveBeenCalled();
	});

	function uploadingPhoto() {
		const upload = Promise.withResolvers<OutboundMessage>();
		const draft: MessageDraft = {
			outbound: () => upload.promise,
			optimistic: {
				type: "Image",
				body: {
					mediaId: 0,
					url: "data:image/jpeg;base64,/9j/",
					width: 4,
					height: 3,
					imageHash: "",
					takenOnGrindr: false,
					createdAt: 0,
				},
			},
		};
		return { draft, upload };
	}

	const uploaded: OutboundMessage = {
		type: "Image",
		body: { mediaId: 920_001 },
	};

	function sendAfterUploads(): OutboundMessage[] {
		const sent: OutboundMessage[] = [];
		sendMessageMock.mockImplementation(
			async ({ message }: { message: MessageDraft["outbound"] }) => {
				sent.push(
					typeof message === "function" ? await message() : message,
				);
				return delivered("server-1", 1234);
			},
		);
		return sent;
	}

	it("shows a photo as sending while it uploads, then sends what the upload returned", async () => {
		const sent = sendAfterUploads();
		const { draft, upload } = uploadingPhoto();
		const state = create();
		await flush();

		state.send([draft]);
		await flush();
		expect(state.messages[0]?.status).toBe("pending");
		expect(sent).toEqual([]);

		upload.resolve(uploaded);
		await flush();

		expect(sent).toEqual([uploaded]);
		expect(state.messages[0]?.status).toBe("sent");
	});

	it("marks the photo failed and sends nothing when its upload fails", async () => {
		const sent = sendAfterUploads();
		const { draft, upload } = uploadingPhoto();
		const state = create();
		await flush();

		state.send([draft]);
		upload.reject(new Error("offline"));
		await flush();

		expect(state.messages[0]?.status).toBe("error");
		expect(sent).toEqual([]);
	});

	it("still sends a photo whose upload finishes after the chat closed", async () => {
		const sent = sendAfterUploads();
		const { draft, upload } = uploadingPhoto();
		const state = create();
		await flush();

		state.send([draft]);
		state.destroy();
		upload.resolve(uploaded);
		await flush();

		expect(sent).toEqual([uploaded]);
		expect(sendMessageMock).toHaveBeenCalledWith(
			expect.objectContaining({ toUserId: PEER_ID }),
		);
	});
});

describe("ConversationState undoing a refused change", () => {
	const page = (...ids: { id: string; at: number }[]) => ({
		messages: ids.map(({ id, at }) => delivered(id, at)),
		profile,
		pageKey: null,
		lastReadTimestamp: null,
	});
	const a = { id: "a", at: 1000 };
	const b = { id: "b", at: 2000 };
	const c = { id: "c", at: 3000 };
	const d = { id: "d", at: 4000 };
	const idsOf = (state: ConversationState) =>
		state.messages.map((m) => m.messageId);

	async function opened() {
		getConversationMock.mockResolvedValue(page(c, b, a));
		const state = create();
		await flush();
		return state;
	}

	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("takes back a reaction that could not be sent", async () => {
		const state = await opened();
		vi.mocked(reactToMessage).mockRejectedValueOnce(new Error("offline"));

		await expect(
			state.reactTo({ messageId: "b", reactionType: 1 }),
		).rejects.toThrow("offline");

		expect(state.messages[1]?.reactions).toEqual([]);
	});

	it("puts a message back in its place after newer ones arrived", async () => {
		const state = await opened();
		const { revert } = state.remove("c");
		getConversationMock.mockResolvedValue(page(d, b, a));
		await state.refresh();

		revert();

		expect(idsOf(state)).toEqual(["d", "c", "b", "a"]);
		expect(updatePreviewMock.mock.lastCall?.[0]).toMatchObject({
			timestamp: d.at,
		});
	});

	it("keeps a deleted message away from a refresh that still has it, until the delete fails", async () => {
		const state = await opened();
		const { revert } = state.remove("b");
		await state.refresh();
		expect(idsOf(state)).toEqual(["c", "a"]);

		revert();
		expect(idsOf(state)).toEqual(["c", "b", "a"]);

		await state.refresh();
		expect(idsOf(state)).toEqual(["c", "b", "a"]);
	});
});
