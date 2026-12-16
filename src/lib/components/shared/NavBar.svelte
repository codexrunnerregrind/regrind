<script lang="ts">
	import { page } from "$app/state";
	import { untrack } from "svelte";

	import { onProfileLoad } from "#lib/api/users/profile-loads.ts";
	import { getProfile, onProfileEdit } from "#lib/api/users/profiles.ts";
	import { getOrCreateConversationsState } from "#lib/chat/conversations-context.svelte.ts";
	import AccountsSheet from "#lib/components/accounts/AccountsSheet.svelte";
	import UserAvatar from "#lib/components/profile/UserAvatar.svelte";
	import { navTabs } from "#lib/components/shared/nav-tabs.ts";
	import { t } from "#lib/i18n/index.ts";
	import { getTapsState } from "#lib/interest/taps-state.svelte.ts";
	import { getViewActivityState } from "#lib/interest/view-activity.svelte.ts";
	import { hapticSelection } from "#lib/platform/haptics.ts";
	import { isFloatingNav } from "#lib/platform/nav-style.svelte.ts";
	import { hasSystemGlass } from "#lib/platform/os.ts";
	import { softKeyboardShrinksPage } from "#lib/platform/soft-keyboard.svelte.ts";
	import { longPressHandlers } from "#lib/util/long-press.ts";
	import { bottomChrome } from "#lib/util/screen-chrome.svelte.ts";
	import { scrollActiveViewToTop } from "#lib/util/scroll.ts";

	let { ourProfileId }: { ourProfileId: number } = $props();

	const glass = $derived(isFloatingNav());
	const systemMaterial = hasSystemGlass();

	// Holding the profile tab opens the account switcher, as on other social apps.
	let accountsOpen = $state(false);
	const holdToSwitch = longPressHandlers(() => (accountsOpen = true));

	function onTabClick(event: MouseEvent, currentTab: boolean) {
		if (currentTab) {
			// Re-tapping the active tab scrolls its view back to the top
			// instead of navigating.
			event.preventDefault();
			scrollActiveViewToTop();
		} else {
			hapticSelection();
		}
	}

	const conversations = untrack(() =>
		getOrCreateConversationsState(ourProfileId),
	);
	const hasUnread = $derived(conversations.hasUnread);

	// Lives here rather than in the Interest route so a view that lands while the
	// user is anywhere else still lights the tab.
	const viewActivity = untrack(() => getViewActivityState(ourProfileId));
	const hasUnseenViews = $derived(viewActivity.hasUnseenViews);

	// Taps light the same tab as views: both are somebody showing interest, and
	// the Interest tab is where either of them is read.
	const taps = untrack(() => getTapsState(ourProfileId));
	const hasUnseenTaps = $derived(taps.hasUnseen);

	// The "You" tab wears the user's own first photo when they have one, so the
	// generic glyph is only a fallback. A failed fetch falls back the same way.
	let ourAvatarHash = $state(
		untrack(() =>
			getProfile(ourProfileId).then(
				(profile) => profile.medias[0]?.mediaHash,
			),
		),
	);

	$effect(() =>
		onProfileEdit(({ profileId, patch }) => {
			if (profileId !== ourProfileId || patch.medias === undefined)
				return;
			ourAvatarHash = Promise.resolve(patch.medias[0]?.mediaHash);
		}),
	);

	// Recovers the avatar when the first fetch failed.
	$effect(() =>
		onProfileLoad(({ profileId, profile }) => {
			if (profileId !== ourProfileId) return;
			ourAvatarHash = Promise.resolve(profile.medias[0]?.mediaHash);
		}),
	);

	// Which tab the pill sits over. A route no tab claims (there is none today,
	// but a future one would) leaves it under the first rather than off-screen.
	const activeIndex = $derived(
		Math.max(
			navTabs.findIndex((tab) => tab.match(page.route.id ?? "")),
			0,
		),
	);
</script>

{#snippet glyph(Icon: (typeof navTabs)[number]["icon"])}
	<Icon class="size-5.25" />
{/snippet}

<!-- Two shapes share one set of tabs. Docked: a full-width bar with a hairline,
     opaque, that the grid scrolls up to. Floating (the Glass appearance
     setting): an inset capsule — the system glass material on iOS, a blur
     behind a tint elsewhere — with a selection pill that slides between tabs.
     The capsule is one size; it does not answer to scrolling. A version that
     contracted as you scrolled down a list shuddered on iOS, the glyphs jumping
     as the labels squeezed in and out, and neither the state machine behind it
     nor the way it was painted turned out to explain it.
     Either way the <nav> keeps the same footprint: its height is pinned to
     --nav-height because that token is what everything else offsets against
     (--content-pb for scroll padding, and the profile composer, which sits
     directly on top of this bar). The capsule floats *inside* that box, so
     switching shapes never moves anything else on the screen. -->
<nav
	aria-label={t("shell.navBar.a11y.navigation")}
	hidden={softKeyboardShrinksPage()}
	class={[
		"fixed bottom-0 z-50 flex h-[calc(var(--nav-height)+var(--safe-area-bottom,0px))] w-full pb-(--safe-area-bottom)",
		{
			// The box itself stops taking taps so the content it floats over stays
			// reachable at the edges; the capsule takes them back.
			"pointer-events-none items-center justify-center px-3": glass,
			"border-t border-border bg-background px-screen": !glass,
		},
	]}
	{@attach bottomChrome}
>
	<div
		class={[
			"relative flex w-full items-stretch",
			{
				"glass-capsule pointer-events-auto h-14 max-w-104 rounded-full px-1.5":
					glass,
				"glass-normal": glass && systemMaterial,
			},
		]}
	>
		{#if glass}
			<!-- One pill, moved, rather than a fill per tab: the slide between tabs is
			     the tab bar's signature, and a shared element is what makes it read as
			     one object moving instead of two crossfading. Width is an exact fifth
			     because every tab is flex-1 in the same row. -->
			<span
				aria-hidden="true"
				class="pointer-events-none absolute inset-y-1.5 left-1.5 w-[calc((100%-0.75rem)/5)] rounded-full bg-primary/15 ring-1 ring-primary/25 transition-transform duration-[380ms] ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none"
				style:transform="translateX(calc({activeIndex} * 100%))"
			></span>
		{/if}
		{#each navTabs as tab (tab.href)}
			{@const active = tab.match(page.route.id ?? "")}
			<a
				href={tab.href}
				data-active={active}
				{...tab.href === "/settings" ? holdToSwitch : {}}
				onclick={(e) => onTabClick(e, active)}
				class="tab"
			>
				<span class="relative">
					{#if tab.href === "/settings"}
						{#await ourAvatarHash}
							{@render glyph(tab.icon)}
						{:then mediaHash}
							{#if mediaHash}
								<!-- Ringed only while active, and only in the docked bar: at 21pt
							     the photo is too small for a color shift to register, so the
							     ring stands in for the tint the glyph tabs get. The floating bar
							     already marks the tab with the pill, and both at once reads as
							     two selections. -->
								<span
									class={[
										"block size-5.25 overflow-hidden rounded-full bg-media-placeholder",
										{
											"ring-2 ring-current":
												active && !glass,
										},
									]}
								>
									<UserAvatar
										{mediaHash}
										class="size-full *:rounded-full"
										size="md"
									/>
								</span>
							{:else}
								{@render glyph(tab.icon)}
							{/if}
						{:catch}
							{@render glyph(tab.icon)}
						{/await}
					{:else}
						{@render glyph(tab.icon)}
					{/if}
					{#if (tab.href === "/chat" && hasUnread) || (tab.href === "/interest" && (hasUnseenViews || hasUnseenTaps))}
						<span
							class="absolute -top-0.5 -right-1 size-2 rounded-full bg-primary"
						></span>
					{/if}
				</span>
				<span
					class="text-3xs leading-none font-medium tracking-[0.02em]"
				>
					{tab.label}
				</span>
			</a>
		{/each}
	</div>
</nav>

<AccountsSheet bind:open={accountsOpen} />

<style lang="postcss">
	@reference "$layout";

	/* Docked: no active pill or fill — the item is colored, and that is the whole
	   active state. The floating bar adds the pill behind it. min-h keeps every
	   item at a 44pt hit target. */
	.tab {
		@apply relative z-1 flex min-h-11 flex-1 flex-col items-center justify-center gap-[5px] text-ink3 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 data-[active=true]:text-primary;
	}
</style>
