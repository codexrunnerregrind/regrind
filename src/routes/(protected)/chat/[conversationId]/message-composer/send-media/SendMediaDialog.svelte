<script lang="ts" module>
	import { t } from "#lib/i18n/index.ts";
	import type {
		OfferedMedia,
		SendMediaOffer,
	} from "./send-media-offer.svelte";

	function titleFor(items: OfferedMedia[]): string {
		const videos = items.filter(
			({ inspection }) => inspection.kind === "video",
		).length;
		const photos = items.length - videos;
		if (items.length === 1) {
			return t(
				videos === 1
					? "chat.composer.sendMedia.a11y.title.video"
					: "chat.composer.sendMedia.a11y.title.photo",
			);
		}
		if (videos === 0) {
			return t("chat.composer.sendMedia.a11y.title.photos", {
				count: photos,
			});
		}
		if (photos === 0) {
			return t("chat.composer.sendMedia.a11y.title.videos", {
				count: videos,
			});
		}
		return t("chat.composer.sendMedia.a11y.title.photosAndVideos", {
			count: items.length,
		});
	}
</script>

<script lang="ts">
	import ArrowClockwiseIcon from "phosphor-svelte/lib/ArrowClockwiseIcon";
	import CropIcon from "phosphor-svelte/lib/CropIcon";
	import PaperPlaneRightIcon from "phosphor-svelte/lib/PaperPlaneRightIcon";
	import SealCheckIcon from "phosphor-svelte/lib/SealCheckIcon";
	import TimerIcon from "phosphor-svelte/lib/TimerIcon";
	import XIcon from "phosphor-svelte/lib/XIcon";
	import { toast } from "svelte-sonner";

	import PhotoEditor from "#lib/components/media/PhotoEditor.svelte";
	import TakenOnGrindrBadge from "#lib/components/media/TakenOnGrindrBadge.svelte";
	import DisplayName from "#lib/components/profile/DisplayName.svelte";
	import UserAvatar from "#lib/components/profile/UserAvatar.svelte";
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";
	import * as Avatar from "#lib/components/ui/avatar/index.ts";
	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import { formatInteger } from "#lib/i18n/format.ts";
	import { dismissOnBackGesture } from "#lib/platform/back-gesture-event.svelte.ts";
	import { localFileOf } from "#lib/platform/media-file.ts";
	import { readMediaBytes } from "#lib/platform/media-picker.ts";
	import { captureToSend, pickToSend } from "./send-now";

	const VIEW_CYCLE: Record<VideoViews, VideoViews> = {
		unlimited: "once",
		once: "repeat",
		repeat: "unlimited",
	};
	const VIEW_LABELS: Record<VideoViews, string> = {
		unlimited: "Off",
		once: "View once",
		repeat: "View twice",
	};
	import type { VideoViews } from "../attachments/drawer-drafts";
	import { rotatePhoto } from "./rotate-photo";
	import SendMediaAdd from "./SendMediaAdd.svelte";
	import SendMediaThumb from "./SendMediaThumb.svelte";

	let { offer }: { offer: SendMediaOffer } = $props();

	const items = $derived(offer.items);

	let latched: OfferedMedia[] = [];
	const shown = $derived.by(() => {
		if (items.length > 0) latched = items;
		return latched;
	});
	const previewing = $derived(items.some((item) => item.previewing));

	let index = $state(0);
	const current = $derived(shown[Math.min(index, shown.length - 1)] ?? null);
	const video = $derived(current?.inspection.kind === "video");

	let editing = $state<{ item: OfferedMedia; url: string } | null>(null);
	let editor = $state<{ render: () => Promise<Blob | null> } | null>(null);
	let busy = $state(false);
	let videoUrl = $state<string | null>(null);

	async function blobOf(item: OfferedMedia): Promise<Blob> {
		const file = localFileOf(item.media);
		if (file !== null) return file;
		const bytes = await readMediaBytes(item.media);
		return new Blob([bytes], { type: item.media.mimeType ?? "" });
	}

	// The clip on screen only: each is read whole into memory.
	$effect(() => {
		const item = current;
		if (item === null || item.inspection.kind !== "video") return;
		let url: string | null = null;
		let stale = false;
		void blobOf(item)
			.then((blob) => {
				if (stale) return;
				url = URL.createObjectURL(blob);
				videoUrl = url;
			})
			.catch((error: unknown) => console.error(error));
		return () => {
			stale = true;
			if (url !== null) URL.revokeObjectURL(url);
			videoUrl = null;
		};
	});

	async function startEditing() {
		const item = current;
		if (item === null || busy) return;
		busy = true;
		try {
			editing = { item, url: URL.createObjectURL(await blobOf(item)) };
		} catch (error) {
			console.error(error);
			toast.error("Couldn't open that photo");
		} finally {
			busy = false;
		}
	}

	function stopEditing() {
		if (editing !== null) URL.revokeObjectURL(editing.url);
		editing = null;
	}

	async function finishEditing() {
		if (editing === null || busy) return;
		busy = true;
		try {
			const blob = (await editor?.render()) ?? null;
			if (blob !== null) await offer.replace(editing.item, blob);
			stopEditing();
		} catch (error) {
			console.error(error);
			toast.error("Couldn't edit that photo");
		} finally {
			busy = false;
		}
	}

	function removeCurrent() {
		if (current === null) return;
		offer.remove(current);
		index = Math.max(0, Math.min(index, items.length - 1));
	}

	const recipient = $derived(offer.recipient);

	function addMore(adding: (conversationId: string) => Promise<void>) {
		const conversationId = offer.conversationId;
		if (conversationId === null) return;
		const before = items.length;
		void adding(conversationId).then(() => {
			if (items.length > before) index = before;
		});
	}

	const expiryOn = $derived(
		current !== null &&
			(video ? current.views !== "unlimited" : current.expiring),
	);
	const expiryLabel = $derived(
		current === null
			? ""
			: video
				? VIEW_LABELS[current.views]
				: current.expiring
					? "10s"
					: "Off",
	);

	const toolClass =
		"flex size-9 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-white/10 disabled:opacity-50";

	function toggleExpiry() {
		if (current === null) return;
		if (video) current.views = VIEW_CYCLE[current.views];
		else current.expiring = !current.expiring;
	}

	async function rotate() {
		const item = current;
		if (item === null || busy) return;
		busy = true;
		try {
			await offer.replace(item, await rotatePhoto(await blobOf(item)));
		} catch (error) {
			console.error(error);
			toast.error("Couldn't rotate that photo");
		} finally {
			busy = false;
		}
	}

	$effect(() => {
		if (items.length === 0) {
			stopEditing();
			index = 0;
		}
	});

	dismissOnBackGesture({
		active: () => items.length > 0,
		dismiss: () => (editing === null ? offer.cancel() : stopEditing()),
	});
</script>

<AlertDialog.Root
	bind:open={
		() => items.length > 0,
		(open) => {
			if (!open) offer.cancel();
		}
	}
>
	<AlertDialog.Content
		class="top-0 left-0 z-modal flex h-(--viewport-height) max-h-none w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none bg-black p-0 pb-0 text-white ring-0 data-[size=default]:max-w-none data-[size=default]:sm:max-w-none dark:ring-0"
		overlayClass="z-modal bg-black"
	>
		<AlertDialog.Title class="sr-only">{titleFor(shown)}</AlertDialog.Title>

		<header
			class="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 pt-[calc(var(--safe-area-top)+--spacing(2))] pb-2 *:first:justify-self-start *:last:justify-self-end"
		>
			{#if editing !== null}
				<button
					type="button"
					class="h-10 cursor-pointer rounded-full px-4 font-medium"
					disabled={busy}
					onclick={stopEditing}
				>
					Cancel
				</button>
				<span class="font-semibold">Edit photo</span>
				<button
					type="button"
					class="flex h-10 cursor-pointer items-center gap-2 rounded-full bg-primary px-4 font-semibold text-primary-foreground disabled:opacity-60"
					disabled={busy}
					onclick={() => void finishEditing()}
				>
					{#if busy}<Spinner class="size-4" />{/if}
					Done
				</button>
			{:else}
				<button
					type="button"
					aria-label="Cancel"
					class="flex size-10 cursor-pointer items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
					onclick={() => offer.cancel()}
				>
					<XIcon class="size-5" />
				</button>
				<!-- Always there: the grid's middle column centres it. -->
				<span class="text-sm font-medium text-white/70 tabular-nums">
					{#if shown.length > 1}
						{formatInteger(Math.min(index, shown.length - 1) + 1)} / {formatInteger(
							shown.length,
						)}
					{/if}
				</span>
				{#if !video && current !== null}
					<div
						data-slot="send-media-tools"
						class="flex items-center rounded-full bg-white/10 p-0.5"
					>
						<button
							type="button"
							aria-label="Rotate"
							class={toolClass}
							disabled={busy || current.previewing}
							onclick={() => void rotate()}
						>
							{#if busy}
								<Spinner class="size-4" />
							{:else}
								<ArrowClockwiseIcon class="size-5" />
							{/if}
						</button>
						<button
							type="button"
							aria-label="Crop"
							class={toolClass}
							disabled={busy || current.previewing}
							onclick={() => void startEditing()}
						>
							<CropIcon class="size-5" />
						</button>
						<button
							type="button"
							aria-label="Taken on Grindr watermark"
							aria-pressed={current.takenOnGrindr}
							class={[
								toolClass,
								{ "text-primary": current.takenOnGrindr },
							]}
							onclick={() =>
								(current.takenOnGrindr =
									!current.takenOnGrindr)}
						>
							<SealCheckIcon
								weight={current.takenOnGrindr
									? "fill"
									: "regular"}
								class="size-5"
							/>
						</button>
					</div>
				{:else}
					<span class="size-10"></span>
				{/if}
			{/if}
		</header>

		<div
			data-slot="send-media-stage"
			class="flex min-h-0 flex-1 items-center justify-center px-2"
		>
			{#if editing !== null}
				{#key editing.url}
					<PhotoEditor
						bind:this={editor}
						src={editing.url}
						watermark={editing.item.takenOnGrindr}
						maxHeight="calc(var(--viewport-height) - 14rem)"
					/>
				{/key}
			{:else if current === null}
				<Spinner class="size-6 text-white/70" />
			{:else if video}
				{#if videoUrl === null}
					<Spinner class="size-6 text-white/70" />
				{:else}
					<!-- svelte-ignore a11y_media_has_caption -->
					<video
						src={videoUrl}
						controls
						playsinline
						autoplay
						class="max-h-full max-w-full rounded-xl"
					></video>
				{/if}
			{:else if current.preview !== null}
				<div class="relative flex max-h-full max-w-full">
					<img
						src={current.preview.dataUrl}
						alt={t("chat.composer.sendMedia.a11y.preview")}
						class="max-h-full max-w-full rounded-xl object-contain"
					/>
					{#if current.takenOnGrindr}
						<TakenOnGrindrBadge class="absolute start-2 bottom-2" />
					{/if}
				</div>
			{:else}
				<Spinner class="size-6 text-white/70" />
			{/if}
		</div>

		{#if editing === null}
			<footer
				class="flex flex-col gap-3 px-3 pt-2 pb-[calc(var(--safe-area-bottom)+--spacing(3))]"
			>
				<div
					class="no-scrollbar flex items-center gap-2 overflow-x-auto px-2 pt-2.5 pb-1"
				>
					{#each shown as item, i (item.media.key)}
						<SendMediaThumb
							{item}
							current={item === current}
							onclick={() => (index = i)}
							onRemove={shown.length > 1 ? removeCurrent : null}
						/>
					{/each}
					<SendMediaAdd
						onCapture={(kind) =>
							addMore((conversationId) =>
								captureToSend({ offer, conversationId, kind }),
							)}
						onGallery={() =>
							addMore((conversationId) =>
								pickToSend({ offer, conversationId }),
							)}
					/>
				</div>
				<div class="flex items-center gap-2">
					{#if recipient !== null}
						<div
							data-slot="send-media-recipient"
							class="flex h-10 min-w-0 items-center gap-2 rounded-full bg-white/10 ps-1 pe-3"
						>
							<Avatar.Root
								class="size-8 shrink-0 after:rounded-full"
							>
								<UserAvatar
									mediaHash={recipient.mediaHash ?? null}
									class="size-full *:rounded-full"
								/>
							</Avatar.Root>
							<DisplayName
								name={recipient.name}
								class="truncate text-sm font-medium"
							/>
						</div>
					{/if}
					<div class="flex-1"></div>
					<button
						type="button"
						aria-label={video
							? "Recipient can watch"
							: "Expire 10 seconds after opening"}
						aria-pressed={expiryOn}
						class={[
							"flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm font-medium ring-1 transition-colors ring-inset",
							{
								"bg-white/10 text-white/80 ring-transparent hover:bg-white/20":
									!expiryOn,
								"bg-primary/15 text-primary ring-primary":
									expiryOn,
							},
						]}
						onclick={toggleExpiry}
					>
						<TimerIcon
							weight={expiryOn ? "fill" : "regular"}
							class="size-5"
						/>
						{expiryLabel}
					</button>
					<button
						type="button"
						aria-label={t("chat.composer.attachments.actions.send")}
						class="relative flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-60"
						disabled={previewing || !offer.sendable}
						onclick={() => offer.send()}
					>
						<PaperPlaneRightIcon weight="fill" class="size-5" />
						{#if shown.length > 1}
							<span
								class="absolute -top-1 -right-1 flex size-5 items-center justify-center rounded-full bg-white text-2xs font-semibold text-black tabular-nums ring-2 ring-black"
							>
								{formatInteger(shown.length)}
							</span>
						{/if}
					</button>
				</div>
			</footer>
		{/if}
	</AlertDialog.Content>
</AlertDialog.Root>
