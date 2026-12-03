import { beforeEach, describe, expect, it, vi } from "vitest";

const { sharedMock, conversationMock } = vi.hoisted(() => ({
	sharedMock: vi.fn(),
	conversationMock: vi.fn(),
}));

vi.mock("#lib/api/messaging/shared-images.ts", () => ({
	getImagesSharedWithMe: sharedMock,
}));
vi.mock("../messages", () => ({ getConversation: conversationMock }));

import type { ApiResponseMessage } from "#lib/model/messaging/messages.ts";
import { collectReceivedPhotos, findPhotoMessage } from "./received-photos";

const THEM = 2;

function image(mediaId: number, timestamp: number) {
	return {
		messageId: `m${mediaId}`,
		senderId: THEM,
		timestamp,
		type: "Image",
		body: { mediaId, url: `https://cdn/${mediaId}`, width: 10, height: 20 },
	} as unknown as ApiResponseMessage;
}

const source = {
	conversationId: "1:2",
	profileId: THEM,
	loaded: [image(3, 300)],
	pageKey: "m3",
};

beforeEach(() => {
	sharedMock.mockReset();
	conversationMock.mockReset();
});

describe("collectReceivedPhotos", () => {
	it("takes the whole list from one request, oldest first, without paging", async () => {
		sharedMock.mockResolvedValue([
			{ mediaId: 3, url: "https://cdn/3", createdTs: 300 },
			{ mediaId: 1, url: "https://cdn/1", createdTs: 100 },
		]);

		const photos = await collectReceivedPhotos(source);

		expect(conversationMock).not.toHaveBeenCalled();
		expect(photos.map((p) => p.mediaId)).toEqual([1, 3]);
		expect(photos[0]?.message).toBeUndefined();
		expect(photos[1]?.message).toBe(source.loaded[0]);
		expect(photos[1]?.width).toBe(10);
	});

	it("falls back to scanning history when the endpoint fails", async () => {
		sharedMock.mockRejectedValue(new Error("404"));
		conversationMock.mockResolvedValue({
			messages: [image(1, 100)],
			pageKey: null,
		});
		vi.spyOn(console, "warn").mockImplementation(() => {});

		const photos = await collectReceivedPhotos(source);

		expect(photos.map((p) => p.mediaId)).toEqual([1, 3]);
	});
});

describe("findPhotoMessage", () => {
	it("pages back until the photo's message turns up", async () => {
		conversationMock
			.mockResolvedValueOnce({ messages: [image(2, 200)], pageKey: "m2" })
			.mockResolvedValueOnce({
				messages: [image(1, 100)],
				pageKey: "m1",
			});

		const found = await findPhotoMessage(source, 1);

		expect(found?.messageId).toBe("m1");
		expect(conversationMock).toHaveBeenCalledTimes(2);
	});
});
