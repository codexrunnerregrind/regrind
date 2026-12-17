import { toast } from "svelte-sonner";

import {
	type CaptureKind,
	captureMedia,
} from "#lib/platform/camera-capture.ts";
import { stageFiles } from "#lib/platform/media-intake.svelte.ts";
import { pickMultipleMedia } from "#lib/platform/media-picker.ts";
import type { SendMediaOffer } from "./send-media-offer.svelte";

type Target = { offer: SendMediaOffer; conversationId: string };

/** Must run inside the tap: the camera input needs the user gesture. */
export function captureToSend({
	offer,
	conversationId,
	kind,
}: Target & { kind: CaptureKind }): Promise<void> {
	return captureMedia(kind)
		.then(async (files) => {
			if (files.length === 0) return;
			const media = await stageFiles(files);
			if (media.length > 0) await offer.offer({ conversationId, media });
		})
		.catch((error: unknown) => {
			console.error(error);
			toast.error("Couldn't open the camera");
		});
}

export async function pickToSend({
	offer,
	conversationId,
}: Target): Promise<void> {
	let media;
	try {
		media = await pickMultipleMedia("media");
	} catch (error) {
		console.error(error);
		toast.error("Couldn't open the picker");
		return;
	}
	if (media.length > 0) await offer.offer({ conversationId, media });
}
