import { getImagesSharedWithMe } from "#lib/api/messaging/shared-images.ts";
import type { ApiResponseMessage } from "#lib/model/messaging/messages.ts";
import { getConversation } from "../messages";

export type ReceivedPhoto = {
	url: string;
	width: number | null;
	height: number | null;
	mediaId: number;
	takenOnGrindr?: boolean;
	createdAt?: number | null;
	// Missing when the message isn't loaded yet; see findPhotoMessage.
	message?: ApiResponseMessage;
};

function isReceivedImage(
	m: ApiResponseMessage,
	profileId: number,
): m is Extract<ApiResponseMessage, { type: "Image" }> {
	return m.type === "Image" && m.senderId === profileId;
}

function toPhotos(
	messages: ApiResponseMessage[],
	profileId: number,
): ReceivedPhoto[] {
	return messages
		.filter((m) => isReceivedImage(m, profileId))
		.map((m) => ({
			url: m.body.url,
			width: m.body.width,
			height: m.body.height,
			mediaId: m.body.mediaId,
			message: m,
		}));
}

type Source = {
	conversationId: string;
	profileId: number;
	// Messages the chat already has, so the first pages aren't refetched.
	loaded: ApiResponseMessage[];
	// Where the chat's own pagination left off; null when it reached the end.
	pageKey: string | null;
};

// One request for the whole list; scanning history is only the fallback.
export async function collectReceivedPhotos(
	source: Source,
): Promise<ReceivedPhoto[]> {
	const { conversationId, profileId, loaded } = source;
	let shared;
	try {
		shared = await getImagesSharedWithMe(conversationId);
	} catch (error) {
		console.warn("Shared images endpoint failed, scanning history", error);
		return await scanReceivedPhotos(source);
	}
	const byMediaId = new Map(
		toPhotos(loaded, profileId).map((p) => [p.mediaId, p]),
	);
	return shared
		.map((image): ReceivedPhoto => {
			const known = byMediaId.get(image.mediaId);
			return {
				url: image.url,
				width: known?.width ?? null,
				height: known?.height ?? null,
				mediaId: image.mediaId,
				takenOnGrindr: image.takenOnGrindr,
				createdAt: image.createdTs ?? null,
				message: known?.message,
			};
		})
		.sort(
			(a, b) =>
				(a.createdAt ?? a.message?.timestamp ?? 0) -
					(b.createdAt ?? b.message?.timestamp ?? 0) ||
				a.mediaId - b.mediaId,
		);
}

async function scanReceivedPhotos({
	conversationId,
	profileId,
	loaded,
	pageKey,
}: Source): Promise<ReceivedPhoto[]> {
	const photos = toPhotos(loaded, profileId);
	const seen = new Set(photos.map((p) => p.mediaId));
	let next = pageKey;
	while (next !== null) {
		const page = await getConversation({ conversationId, pageKey: next });
		for (const photo of toPhotos(page.messages, profileId)) {
			if (seen.has(photo.mediaId)) continue;
			seen.add(photo.mediaId);
			photos.push(photo);
		}
		next = page.pageKey;
	}
	return photos.reverse();
}

// Pages back through history until the photo's message turns up, so a reply or
// reaction from the gallery can target it.
export async function findPhotoMessage(
	{ conversationId, profileId, pageKey }: Omit<Source, "loaded">,
	mediaId: number,
): Promise<ApiResponseMessage | undefined> {
	let next = pageKey;
	while (next !== null) {
		const page = await getConversation({ conversationId, pageKey: next });
		const hit = page.messages.find(
			(m) => isReceivedImage(m, profileId) && m.body.mediaId === mediaId,
		);
		if (hit) return hit;
		next = page.pageKey;
	}
	return undefined;
}
