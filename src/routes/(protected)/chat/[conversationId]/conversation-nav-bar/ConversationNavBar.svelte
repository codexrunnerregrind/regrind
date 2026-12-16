<script lang="ts">
	import ArrowLeftIcon from "phosphor-svelte/lib/ArrowLeftIcon";

	import ProgressiveBlur from "#lib/components/shared/ProgressiveBlur.svelte";
	import { Skeleton } from "#lib/components/ui/skeleton/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import { getConversationState } from "../conversation-state.svelte";
	import ChatSearchBar from "./ChatSearchBar.svelte";
	import ConversationActionsMenu from "./ConversationActionsMenu.svelte";
	import ConversationNavBarProfile from "./ConversationNavBarProfile.svelte";
	import ConversationSharedAlbums from "./ConversationSharedAlbums.svelte";

	const conversationState = $derived(getConversationState()());

	let searching = $state(false);
</script>

<!-- Own layer, or WebKit paints keyboard-sliding messages over it. -->
<ProgressiveBlur
	direction="topToBottom"
	class={[
		"absolute z-10 h-19 w-full shrink-0 transform-gpu",
		{ "border-b border-border": searching },
	]}
	bgClass={searching
		? "max-split:bg-background split:bg-card"
		: "bg-linear-to-b max-split:from-background split:from-card to-transparent split:[--pblur-flat:var(--color-card)]"}
	contentClass="flex items-center h-full"
	tag="nav"
	aria-label={t("chat.conversation.navBar.a11y.navigation")}
>
	{#if searching}
		<button
			type="button"
			aria-label={t("chat.conversation.navBar.search.close")}
			class="flex h-full items-center py-4 pr-1 pl-3"
			onclick={() => (searching = false)}
		>
			<ArrowLeftIcon size={26} />
		</button>
	{:else}
		<a
			href="/chat"
			aria-label={t("chat.conversation.navBar.a11y.back")}
			class="flex h-full items-center py-4 pr-1 pl-3"
		>
			<ArrowLeftIcon size={26} />
		</a>
	{/if}
	{#if searching}
		<ChatSearchBar onClose={() => (searching = false)} />
	{:else if conversationState.profile !== null}
		<ConversationNavBarProfile
			profile={conversationState.profile}
			typing={conversationState.typing}
		/>
		<ConversationSharedAlbums
			profileId={conversationState.profile.profileId}
			name={conversationState.profile.name}
		/>
		<ConversationActionsMenu
			profileId={conversationState.profile.profileId}
		/>
	{:else if conversationState.error}
		<span class="flex-1">{t("chat.conversation.errors.loadFailed")}</span>
	{:else}
		<div class="flex flex-1 items-center gap-3 py-4 ps-1">
			<Skeleton class="size-avatar rounded-full" />
			<div class="flex flex-col gap-2">
				<Skeleton class="h-4 w-20 rounded-md" />
				<Skeleton class="h-3 w-12 rounded-md" />
			</div>
		</div>
	{/if}
</ProgressiveBlur>
