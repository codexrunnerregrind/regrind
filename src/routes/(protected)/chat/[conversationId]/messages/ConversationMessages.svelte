<script lang="ts">
	import { tick, untrack } from "svelte";
	import { SvelteSet } from "svelte/reactivity";
	import type { Attachment } from "svelte/attachments";

	import { getChatWallpaperSnapshot } from "#lib/app-data/preferences.svelte.ts";
	import DataRefreshControl from "#lib/components/feedback/DataRefreshControl.svelte";
	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import { hapticImpact } from "#lib/platform/haptics.ts";
	import { keyboardDragDismiss } from "#lib/platform/keyboard-drag-dismiss.ts";
	import { answerStatusBarTaps } from "#lib/platform/status-bar-tap.ts";
	import { preferredScrollBehavior } from "#lib/util/reduced-motion.ts";
	import {
		followInsertionsAbove,
		jumpThenGlideToTop,
	} from "#lib/util/scroll.ts";
	import { getConversationState } from "../conversation-state.svelte";
	import ConversationError from "./ConversationError.svelte";
	import ConversationPaginationSentinel from "./ConversationPaginationSentinel.svelte";
	import MessageAnnouncements from "./MessageAnnouncements.svelte";
	import MessagesList from "./MessagesList.svelte";
	import MessagesListSkeleton from "./MessagesListSkeleton.svelte";
	import {
		holdReadingAnchor,
		readingAnchor,
		nearTop as scrolledNearTop,
	} from "./reading-anchor";
	import ScrollToBottomButton from "./ScrollToBottomButton.svelte";

	const conversationState = $derived(getConversationState()());

	let container: HTMLDivElement | null = $state(null);
	let content: HTMLDivElement | null = $state(null);
	let refreshControl: DataRefreshControl | undefined = $state();

	const FLOOR_SLOP_PX = 16;

	let atFloor = $state(true);
	// Paging runs ahead of the reader; the spinner is for when they catch up.
	let nearTop = $state(true);
	let lastScrollTop = 0;
	// Seen-ness is tracked by message identity, never by comparing timestamps:
	// merges adopt server timestamps for messages already on screen, and a
	// watermark would re-count them as new.
	const seenMessageIds = new SvelteSet<string>();

	$effect(markMessagesSeenAtFloor);

	function markMessagesSeenAtFloor(): void {
		if (!atFloor) return;
		// the conversation-switch clear() must retrigger this refill, in
		// whichever order the two effects run
		void seenMessageIds.size;
		const messages = conversationState.messages;
		untrack(() => {
			for (const message of messages)
				seenMessageIds.add(message.messageId);
		});
	}

	function floorDistance() {
		if (!container) return 0;
		return (
			container.scrollHeight -
			container.clientHeight -
			container.scrollTop
		);
	}

	let scrollingToRest = false;
	let scrollingToRestTimer: ReturnType<typeof setTimeout> | null = null;

	async function scrollToRest(behavior: ScrollBehavior) {
		await tick();
		atFloor = true;
		if (behavior === "smooth") {
			scrollingToRest = true;
			if (scrollingToRestTimer !== null)
				clearTimeout(scrollingToRestTimer);
			scrollingToRestTimer = setTimeout(endScrollingToRest, 1500);
		}
		refreshControl?.scrollToRest(behavior);
		if (floorDistance() <= 1) endScrollingToRest();
	}

	function endScrollingToRest() {
		scrollingToRest = false;
		if (scrollingToRestTimer !== null) {
			clearTimeout(scrollingToRestTimer);
			scrollingToRestTimer = null;
		}
	}

	// Only moving up leaves the floor: media decoding under a scroll event that
	// is still in flight also opens a gap, and must not unpin the list.
	function updateAtFloor() {
		const top = container?.scrollTop ?? 0;
		const movedUp = top < lastScrollTop - 1;
		lastScrollTop = top;
		atFloor = floorDistance() <= FLOOR_SLOP_PX || (atFloor && !movedUp);
	}

	function scrollToOldestLoaded(scroller: HTMLElement): void {
		endScrollingToRest();
		const oldest = scroller.querySelector<HTMLElement>(
			'[data-slot="message"]',
		);
		jumpThenGlideToTop({
			element: scroller,
			landing: oldest
				? followInsertionsAbove({ scroller, anchor: oldest })
				: undefined,
		});
	}

	const scrollsToOldestOnStatusBarTap: Attachment<HTMLElement> = (scroller) =>
		answerStatusBarTaps({
			scroller,
			scrollToTop: () => scrollToOldestLoaded(scroller),
		});

	// A box resize can clamp the scroll before the observer runs; that scroll
	// belongs to the resize, not the reader.
	let observedHeight: number | undefined;

	function resizePending(): boolean {
		return (
			observedHeight !== undefined &&
			container?.clientHeight !== observedHeight
		);
	}

	function onContainerScroll() {
		if (resizePending()) return;
		if (container) nearTop = scrolledNearTop(container);
		if (scrollingToRest) {
			lastScrollTop = container?.scrollTop ?? 0;
			if (floorDistance() <= 1) endScrollingToRest();
			return;
		}
		updateAtFloor();
	}

	function onContainerScrollEnd() {
		if (resizePending()) return;
		endScrollingToRest();
		updateAtFloor();
	}

	$effect(stopSmoothScrollOnGesture);

	function stopSmoothScrollOnGesture() {
		const el = container;
		if (!el) return;
		el.addEventListener("wheel", endScrollingToRest, { passive: true });
		el.addEventListener("touchstart", endScrollingToRest, {
			passive: true,
		});
		return () => {
			el.removeEventListener("wheel", endScrollingToRest);
			el.removeEventListener("touchstart", endScrollingToRest);
		};
	}

	let scrollDone = false;
	let lastFirstId = "";

	$effect(resetForNewConversation);

	function resetForNewConversation(): void {
		void conversationState.conversationId;
		untrack(() => {
			scrollDone = false;
			lastFirstId = "";
			atFloor = true;
			nearTop = true;
			lastScrollTop = 0;
			seenMessageIds.clear();
			endScrollingToRest();
		});
	}

	$effect(scrollToRestWhenLoaded);

	function scrollToRestWhenLoaded(): void {
		if (!conversationState.loading && !scrollDone && container) {
			scrollDone = true;
			void scrollToRest("instant");
		}
	}

	$effect(followNewMessages);

	function followNewMessages(): void {
		const firstMessage = conversationState.messages.at(0);
		const firstId = firstMessage?.messageId ?? "";
		if (
			scrollDone &&
			firstMessage &&
			firstId &&
			firstId !== lastFirstId &&
			lastFirstId !== ""
		) {
			if (
				firstMessage.senderId === conversationState.ourProfileId ||
				untrack(() => atFloor)
			) {
				void scrollToRest(preferredScrollBehavior());
			}
		}
		lastFirstId = firstId;
	}

	$effect(() => {
		return keepRestingOnResizeEffect();
	});

	/**
	 * The composer grows and shrinks under the list — a reply preview appearing,
	 * a message wrapping onto a third line — and every time it does, the list
	 * loses that much height from its bottom. Watching the list's own box rather
	 * than the composer's keeps the newest message resting on the floor no
	 * matter what changed size, and needs nothing measured to do it. The
	 * transcript is watched for the same reason: photo bubbles stand at a
	 * placeholder ratio until they decode, well after the opening scroll.
	 */
	function keepRestingOnResizeEffect() {
		const el = container;
		if (!el) return;
		observedHeight = undefined;
		let anchor = readingAnchor(el);
		let gap = 0;
		const remember = () => {
			if (resizePending()) return;
			anchor = readingAnchor(el);
			gap = floorDistance();
		};
		el.addEventListener("scroll", remember, { passive: true });
		const observer = new ResizeObserver(() => {
			untrack(() => {
				const resized = resizePending();
				observedHeight = el.clientHeight;
				if (atFloor) {
					el.scrollTop = el.scrollHeight;
				} else if (resized) {
					// The keyboard or composer moved the bottom edge, where the
					// reader's eyes are.
					el.scrollTop = el.scrollHeight - el.clientHeight - gap;
				} else {
					// Media bubbles take their real size only once decoded.
					holdReadingAnchor(el, anchor);
				}
				lastScrollTop = el.scrollTop;
				anchor = readingAnchor(el);
				gap = floorDistance();
			});
		});
		observer.observe(el);
		if (content) observer.observe(content);
		return () => {
			observer.disconnect();
			el.removeEventListener("scroll", remember);
		};
	}
</script>

<div
	class={[
		"relative flex min-h-0 max-w-full flex-1 flex-col bg-chat-background",
		{ "chat-wallpaper": getChatWallpaperSnapshot() },
	]}
>
	<!-- `relative` keeps the transcript above the wallpaper's ::before. -->
	<div
		data-slot="messages-scroller"
		class="relative flex min-h-0 max-w-full flex-1 flex-col gap-1 overflow-auto overscroll-contain px-4.5 pt-20 pb-1.5 *:first:mt-auto"
		bind:this={container}
		style:overflow-anchor="none"
		onscroll={onContainerScroll}
		onscrollend={onContainerScrollEnd}
		{@attach keyboardDragDismiss}
		{@attach scrollsToOldestOnStatusBarTap}
	>
		{#if conversationState.loading}
			{#key conversationState.conversationId}
				<MessagesListSkeleton />
			{/key}
		{:else if conversationState.error}
			<ConversationError />
		{:else}
			<div
				data-refresh-content
				class="min-h-overscrollable flex shrink-0 flex-col justify-end gap-1"
				bind:this={content}
			>
				<ConversationPaginationSentinel {container} />
				<MessagesList {seenMessageIds} />
			</div>
		{/if}
	</div>
	<!-- Floated over the list rather than sitting above the oldest bubble: in the
	     flow it took ~124px the moment a fetch started and gave them back when it
	     finished, shoving the messages the reader is looking at down and up again
	     on every page. -->
	{#if conversationState.loadingMore && nearTop}
		<Spinner
			class="absolute top-22 left-1/2 z-10 shrink-0 -translate-x-1/2"
		/>
	{/if}
	{#if !conversationState.loading && (conversationState.messages.length > 0 || !conversationState.error)}
		<DataRefreshControl
			bind:this={refreshControl}
			{container}
			updating={conversationState.refreshing &&
				!conversationState.quietRefresh}
			containerClass="bottom-0"
			failed={conversationState.refreshFailed}
			hintOffset={8}
			position="bottom"
			onrefresh={() => {
				hapticImpact("light");
				void conversationState.refresh();
			}}
		/>
		{#key conversationState.conversationId}
			<MessageAnnouncements />
		{/key}
		{#if !atFloor}
			<ScrollToBottomButton
				{seenMessageIds}
				onclick={() => void scrollToRest(preferredScrollBehavior())}
			/>
		{/if}
	{/if}
</div>
