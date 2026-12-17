import { createContext, onDestroy, untrack } from "svelte";
import { toast } from "svelte-sonner";

import {
	chatMediaFailureMessage,
	uploadChatMediaFile,
	uploadWatermarkedPhoto,
} from "#lib/api/messaging/chat-media.ts";
import { uploadRefusalMessage } from "#lib/api/methods.ts";
import { t } from "#lib/i18n/index.ts";
import { chatMediaMaxLabel } from "#lib/model/messaging/chat-media-limits.ts";
import {
	discardStagedMedia,
	type MediaPreview,
	previewMedia,
} from "#lib/platform/media-file.ts";
import {
	type ScreenedMedia,
	screenMedia,
	stageFiles,
} from "#lib/platform/media-intake.svelte.ts";
import { createSerialQueue } from "#lib/util/serial-queue.ts";
import type { PickedMedia } from "#lib/platform/media-picker.ts";
import { sendNowDraft, type VideoViews } from "../attachments/drawer-drafts";
import type { MessageComposerContext } from "../message-composer-context.svelte";

export type OfferedMedia = ScreenedMedia & {
	preview: MediaPreview | null;
	previewing: boolean;
	/** Photos: gone 10 seconds after opening. */
	expiring: boolean;
	/** Videos: how often the recipient may watch. */
	views: VideoViews;
	/** Photos: stamped "Taken on Grindr". */
	takenOnGrindr: boolean;
};

const SETTINGS = {
	expiring: false,
	views: "unlimited",
	takenOnGrindr: false,
} as const satisfies Pick<OfferedMedia, "expiring" | "views" | "takenOnGrindr">;

async function upload({
	media,
	inspection,
	takenOnGrindr,
}: OfferedMedia): Promise<number> {
	try {
		if (takenOnGrindr && inspection.kind === "photo") {
			return (await uploadWatermarkedPhoto(media)).mediaId;
		}
		return (await uploadChatMediaFile(media, { inspection })).mediaId;
	} catch (error) {
		toast.error(chatMediaFailureMessage(error));
		throw error;
	}
}

export class SendMediaOffer {
	items = $state<OfferedMedia[]>([]);
	#conversationId = $state<string | null>(null);
	#composers = $state.raw<MessageComposerContext[]>([]);

	get conversationId(): string | null {
		return this.#conversationId;
	}

	get recipient() {
		return this.#composer()?.().recipient ?? null;
	}

	get sendable(): boolean {
		const composer = this.#composer();
		return composer !== undefined && !composer().disabled;
	}

	#composer(): MessageComposerContext | undefined {
		return this.#composers.findLast(
			(composer) => composer().conversationId === this.#conversationId,
		);
	}

	#lent(conversationId: string): boolean {
		return this.#composers.some(
			(composer) => composer().conversationId === conversationId,
		);
	}

	lend(composer: MessageComposerContext): void {
		$effect(() => {
			this.#composers = [...untrack(() => this.#composers), composer];
			return () => {
				this.#composers = this.#composers.filter(
					(lent) => lent !== composer,
				);
			};
		});
	}

	async offer({
		conversationId,
		media,
	}: {
		conversationId: string;
		media: PickedMedia[];
	}): Promise<void> {
		const screened = await screenMedia({ media, videos: true });
		if (screened.length === 0) return;
		if (!this.#lent(conversationId)) {
			await discardStagedMedia(screened.map((item) => item.media));
			return;
		}
		if (this.#conversationId !== conversationId) this.cancel();
		this.#conversationId = conversationId;
		const start = this.items.length;
		this.items.push(
			...screened.map((item) => ({
				...item,
				...SETTINGS,
				preview: null,
				previewing: item.inspection.kind === "photo",
			})),
		);
		for (const item of this.items.slice(start)) {
			if (item.previewing) void this.#loadPreview(item);
		}
	}

	async #loadPreview(item: OfferedMedia): Promise<void> {
		try {
			item.preview = await previewMedia(item.media);
		} catch (error) {
			console.error(error);
			toast.error(
				uploadRefusalMessage({
					error,
					limitLabel: chatMediaMaxLabel(),
				}) ?? t("chat.composer.sendMedia.errors.previewFailed"),
			);
			this.items = this.items.filter((offered) => offered !== item);
			void discardStagedMedia([item.media]);
		} finally {
			item.previewing = false;
		}
	}

	/** Swaps a photo for its edited copy. */
	async replace(item: OfferedMedia, blob: Blob): Promise<boolean> {
		const type = blob.type === "" ? "image/jpeg" : blob.type;
		const [media] = await stageFiles([
			new File([blob], "edited.jpg", { type }),
		]);
		if (media === undefined) return false;
		const [screened] = await screenMedia({ media: [media], videos: false });
		if (screened === undefined) return false;
		const index = this.items.indexOf(item);
		if (index === -1) {
			await discardStagedMedia([media]);
			return false;
		}
		this.items[index] = {
			...screened,
			expiring: item.expiring,
			views: item.views,
			takenOnGrindr: item.takenOnGrindr,
			preview: null,
			previewing: true,
		};
		void discardStagedMedia([item.media]);
		const replaced = this.items[index];
		if (replaced !== undefined) void this.#loadPreview(replaced);
		return true;
	}

	remove(item: OfferedMedia): void {
		this.items = this.items.filter((offered) => offered !== item);
		void discardStagedMedia([item.media]);
	}

	send(): void {
		const composer = this.#composer();
		if (composer === undefined) return;
		const items = this.items;
		this.items = [];
		const inTurn = createSerialQueue();
		void composer().sendMessages(
			items.map((item) =>
				sendNowDraft({
					inspection: item.inspection,
					preview: item.preview,
					expiring: item.expiring,
					views: item.views,
					takenOnGrindr: item.takenOnGrindr,
					upload: () => inTurn(() => upload(item)),
				}),
			),
		);
	}

	cancel(): void {
		const items = this.items;
		this.items = [];
		void discardStagedMedia(items.map(({ media }) => media));
	}

	keepFor(conversationId: string | null): void {
		untrack(() => {
			if (this.#conversationId !== conversationId) this.cancel();
		});
	}
}

const [getSendMediaOffer, setSendMediaOffer] = createContext<SendMediaOffer>();

export { getSendMediaOffer };

export function provideSendMediaOffer(): SendMediaOffer {
	const offer = new SendMediaOffer();
	setSendMediaOffer(offer);
	onDestroy(() => offer.cancel());
	return offer;
}
