<script lang="ts">
	import { goto } from "$app/navigation";
	import BellIcon from "phosphor-svelte/lib/BellIcon";
	import BellSimpleSlashIcon from "phosphor-svelte/lib/BellSimpleSlashIcon";
	import DotsThreeIcon from "phosphor-svelte/lib/DotsThreeIcon";
	import EyeSlashIcon from "phosphor-svelte/lib/EyeSlashIcon";
	import FlagIcon from "phosphor-svelte/lib/FlagIcon";
	import ImageIcon from "phosphor-svelte/lib/ImageIcon";
	import ProhibitIcon from "phosphor-svelte/lib/ProhibitIcon";
	import PushPinIcon from "phosphor-svelte/lib/PushPinIcon";
	import PushPinSlashIcon from "phosphor-svelte/lib/PushPinSlashIcon";
	import StarIcon from "phosphor-svelte/lib/StarIcon";
	import UserIcon from "phosphor-svelte/lib/UserIcon";
	import { toast } from "svelte-sonner";

	import { blockUser } from "#lib/api/browse/blocks.ts";
	import { hideUser, unhideUser } from "#lib/api/browse/hides.ts";
	import { showErrorToast } from "#lib/api/error-toast.ts";
	import { preferencesSnapshot } from "#lib/app-data/preferences.svelte.ts";
	import { getConversations } from "#lib/chat/conversations-context.svelte.ts";
	import { openImageGalleryLightbox } from "#lib/chat/image-gallery.ts";
	import BlockProfileDialog from "#lib/components/profile/BlockProfileDialog.svelte";
	import { quickFavorite } from "#lib/components/profile/peek/peek-state.svelte.ts";
	import ReportSheet from "#lib/components/report/ReportSheet.svelte";
	import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.ts";
	import { draftFromMessage } from "#lib/model/messaging/messages.ts";
	import { profileMediaUrl } from "#lib/util/media.ts";
	import { getConversationState } from "../conversation-state.svelte";
	import { collectReceivedPhotos, findPhotoMessage } from "./received-photos";
	import type { ReceivedPhoto } from "./received-photos";

	// The reaction the double-tap on a message bubble sends, mirrored here so the
	// viewer's 🔥 lands as the same reaction.
	const FIRE_REACTION = 1;

	const ITEM = "min-h-11 gap-3 text-[15px]";

	let { profileId }: { profileId: number } = $props();

	const conversationState = $derived(getConversationState()());
	const conversations = getConversations();
	// Absent when the chat was opened before the inbox loaded it.
	const entry = $derived(
		conversations.entries.find(
			(e) => e.data.conversationId === conversationState.conversationId,
		),
	);
	const flags = $derived(entry && !entry.data.locked ? entry.data : null);

	// Every photo here came from them, so the viewer gets the same header and
	// reply bar as tapping one of these photos in the conversation would.
	function chromeFor(photos: ReceivedPhoto[]) {
		const profile = conversationState.profile;
		return {
			header: {
				profileId: profile?.profileId ?? profileId,
				name: profile?.name,
				fallbackName: "Received photos",
				avatarUrl:
					profile?.mediaHash === undefined ||
					profile.mediaHash === null
						? null
						: profileMediaUrl({
								mediaHash: profile.mediaHash,
								size: "thumb",
							}),
				// The conversation profile reports metres, the viewer takes kilometres.
				distanceKm:
					profile?.distance === undefined || profile.distance === null
						? null
						: profile.distance / 1000,
			},
			actions: {
				onReply: async (text: string, index: number) => {
					const target = await messageFor(photos[index]);
					if (target) conversationState.setReplyTo(target);
					conversationState.send([
						draftFromMessage({ type: "Text", body: { text } }),
					]);
				},
				onReact: async (index: number) => {
					const target = await messageFor(photos[index]);
					if (!target) return;
					await conversationState.reactTo({
						messageId: target.messageId,
						reactionType: FIRE_REACTION,
					});
				},
			},
		};
	}

	async function messageFor(photo: ReceivedPhoto | undefined) {
		if (!photo) return undefined;
		photo.message ??=
			conversationState.messages.find(
				(m) => m.type === "Image" && m.body.mediaId === photo.mediaId,
			) ??
			(await findPhotoMessage(
				{
					conversationId: conversationState.conversationId,
					profileId,
					pageKey: conversationState.pageKey,
				},
				photo.mediaId,
			).catch((error: unknown) => {
				console.error(error);
				return undefined;
			}));
		return photo.message;
	}

	let teardown: (() => void) | undefined;
	let collecting = $state(false);

	async function openReceivedPhotos() {
		if (collecting) return;
		collecting = true;
		// Only shown if the lookup is slow, e.g. when it falls back to a scan.
		let toastId: string | number | undefined;
		const slow = setTimeout(() => {
			toastId = toast.loading("Looking for received photos…");
		}, 400);
		let receivedPhotos: ReceivedPhoto[];
		try {
			receivedPhotos = await collectReceivedPhotos({
				conversationId: conversationState.conversationId,
				profileId,
				loaded: conversationState.messages.filter(
					(m) => m.status === "sent",
				),
				pageKey: conversationState.pageKey,
			});
		} catch (error) {
			console.error(error);
			showErrorToast({ label: "Failed to load received photos", error });
			return;
		} finally {
			collecting = false;
			clearTimeout(slow);
			if (toastId !== undefined) toast.dismiss(toastId);
		}
		if (receivedPhotos.length === 0) {
			toast.info("No received photos yet");
			return;
		}
		teardown?.();
		teardown = undefined;
		openImageGalleryLightbox(receivedPhotos, {
			chrome: chromeFor(receivedPhotos),
			onClosed: () => {
				teardown?.();
				teardown = undefined;
			},
		})
			.then((destroy) => {
				teardown = destroy;
			})
			.catch((error) => {
				console.error(error);
				showErrorToast({
					label: "Failed to open received photos",
					error,
				});
			});
	}

	let blockOpen = $state(false);
	let blocking = $state(false);

	// Their profile stops resolving once blocked, so the conversation view has
	// nothing left to show — leave it rather than sit on a broken header.
	function leaveConversation() {
		void goto("/chat");
	}

	async function blockWithoutConfirming() {
		if (blocking) return;
		blocking = true;
		try {
			await blockUser({ profileId });
			toast.success("User blocked");
			leaveConversation();
		} catch (error) {
			console.error(error);
			showErrorToast({ label: "Failed to block user", error });
		} finally {
			blocking = false;
		}
	}

	let hiding = $state(false);

	async function hideProfile() {
		if (hiding) return;
		hiding = true;
		try {
			await hideUser({ profileId });
			toast.success("Profile hidden", {
				action: {
					label: "Undo",
					onClick: () =>
						void unhideUser({ profileId }).catch(
							(error: unknown) => {
								console.error(error);
								showErrorToast({
									label: "Failed to unhide user",
									error,
								});
							},
						),
				},
			});
		} catch (error) {
			console.error(error);
			showErrorToast({ label: "Failed to hide user", error });
		} finally {
			hiding = false;
		}
	}

	let reportOpen = $state(false);

	$effect(() => () => teardown?.());
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<button
				type="button"
				aria-label="Conversation menu"
				class="flex h-full w-14 shrink-0 items-center justify-center text-foreground"
				{...props}
			>
				<DotsThreeIcon size={26} weight="bold" />
			</button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content class="min-w-56" align="end">
		<DropdownMenu.Item
			class={ITEM}
			onSelect={() => void openReceivedPhotos()}
		>
			<ImageIcon class="size-5" />
			Received photos
		</DropdownMenu.Item>
		<DropdownMenu.Item
			class={ITEM}
			onSelect={() => void goto(`/profile/${profileId}`)}
		>
			<UserIcon class="size-5" />
			View profile
		</DropdownMenu.Item>
		{#if flags}
			<DropdownMenu.Item
				class={ITEM}
				onSelect={() => void quickFavorite(profileId, !flags.favorite)}
			>
				<StarIcon
					class="size-5"
					weight={flags.favorite ? "fill" : "regular"}
				/>
				{flags.favorite ? "Remove from favorites" : "Add to favorites"}
			</DropdownMenu.Item>
			<DropdownMenu.Separator />
			<DropdownMenu.Item
				class={ITEM}
				onSelect={() =>
					void conversations.setPinned({
						conversationIds: [conversationState.conversationId],
						pinned: !flags.pinned,
					})}
			>
				{#if flags.pinned}<PushPinSlashIcon
						class="size-5"
					/>{:else}<PushPinIcon class="size-5" />{/if}
				{flags.pinned ? "Unpin chat" : "Pin chat"}
			</DropdownMenu.Item>
			<DropdownMenu.Item
				class={ITEM}
				onSelect={() =>
					void conversations.setMuted({
						conversationIds: [conversationState.conversationId],
						muted: !flags.muted,
					})}
			>
				{#if flags.muted}<BellIcon
						class="size-5"
					/>{:else}<BellSimpleSlashIcon class="size-5" />{/if}
				{flags.muted ? "Unmute notifications" : "Mute notifications"}
			</DropdownMenu.Item>
		{/if}
		<DropdownMenu.Separator />
		<DropdownMenu.Item
			class={ITEM}
			disabled={hiding}
			onSelect={() => void hideProfile()}
		>
			<EyeSlashIcon class="size-5" />
			Hide profile
		</DropdownMenu.Item>
		<DropdownMenu.Item
			variant="destructive"
			class={ITEM}
			onSelect={() => (reportOpen = true)}
		>
			<FlagIcon class="size-5" />
			Report
		</DropdownMenu.Item>
		<DropdownMenu.Item
			variant="destructive"
			class={ITEM}
			disabled={blocking}
			onSelect={() => {
				if (preferencesSnapshot().confirmBlock) blockOpen = true;
				else void blockWithoutConfirming();
			}}
		>
			<ProhibitIcon class="size-5" />
			Block
		</DropdownMenu.Item>
	</DropdownMenu.Content>
</DropdownMenu.Root>

<BlockProfileDialog
	bind:open={blockOpen}
	{profileId}
	name={conversationState.profile?.name ?? null}
	onBlocked={leaveConversation}
/>

<ReportSheet
	bind:open={reportOpen}
	target={{ kind: "profile", profileId }}
	onBlock={() => void blockWithoutConfirming()}
/>
