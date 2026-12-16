<script lang="ts">
	import DisplayName from "#lib/components/profile/DisplayName.svelte";
	import DistanceFormatted from "#lib/components/profile/DistanceFormatted.svelte";
	import ProfileStatusIndicator from "#lib/components/profile/ProfileStatusIndicator.svelte";
	import UserAvatar from "#lib/components/profile/UserAvatar.svelte";
	import * as Avatar from "#lib/components/ui/avatar/index.ts";
	import * as Card from "#lib/components/ui/card/index.ts";
	import { t } from "#lib/i18n/index.ts";
	import type { ConversationProfile } from "../conversation-state.svelte";

	let {
		profile,
		typing = false,
	}: { profile: ConversationProfile; typing?: boolean } = $props();
</script>

<a href="/profile/{profile.profileId}" class="flex-1 py-4 ps-1 pe-2">
	<Card.Header class="flex items-center gap-3 px-0">
		<Avatar.Root class="size-avatar after:rounded-full">
			<UserAvatar
				mediaHash={profile.mediaHash ?? null}
				class="size-full *:rounded-full"
				size="lg"
			/>
		</Avatar.Root>
		<div class="flex min-w-0 flex-col">
			<Card.Title
				role="heading"
				aria-level={1}
				class={[
					"flex min-w-0 items-center gap-1 text-row font-semibold",
					{ "text-muted-foreground": !profile.name },
				]}
			>
				<ProfileStatusIndicator onlineUntil={profile.onlineUntil} />
				<DisplayName name={profile.name} class="truncate" />
			</Card.Title>
			{#if typing}
				<Card.Description
					data-slot="conversation-typing"
					class="truncate text-meta font-medium text-primary"
				>
					Typing…
				</Card.Description>
			{:else if profile.distance === null}
				<Card.Description class="truncate text-meta text-ink3">
					{t("chat.conversation.navBar.distanceUnknown")}
				</Card.Description>
			{:else}
				<Card.Description class="truncate text-meta text-ink3">
					<DistanceFormatted distance={profile.distance} />
				</Card.Description>
			{/if}
		</div>
	</Card.Header>
</a>
