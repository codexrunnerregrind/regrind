<script lang="ts">
	import CaretDownIcon from "phosphor-svelte/lib/CaretDownIcon";
	import CaretUpIcon from "phosphor-svelte/lib/CaretUpIcon";
	import MagnifyingGlassIcon from "phosphor-svelte/lib/MagnifyingGlassIcon";
	import { tick, untrack } from "svelte";
	import { toast } from "svelte-sonner";

	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import { formatInteger } from "#lib/i18n/format.ts";
	import { t } from "#lib/i18n/index.ts";
	import { scrollToMessage } from "#lib/util/scroll.ts";
	import type { ApiResponseMessage } from "#lib/model/messaging/messages.ts";
	import { getConversationState } from "../conversation-state.svelte";
	import { getConversation } from "../messages";
	import { findMatchingMessageIds } from "./chat-search";

	let { onClose }: { onClose: () => void } = $props();

	const MAX_HISTORY_PAGES = 500;

	const conversationState = $derived(getConversationState()());

	let query = $state("");
	let index = $state(0);
	let jumping = $state(false);
	let input: HTMLInputElement | null = $state(null);

	function scrollTo(id: string): boolean {
		const bar = input?.closest("nav")?.getBoundingClientRect();
		return scrollToMessage(id, { coveredTop: bar?.bottom ?? 0 });
	}

	// Pages older than what the chat has loaded, fetched once for searching.
	const history: ApiResponseMessage[] = $state([]);
	let historyDone = $state(false);

	const matches = $derived(
		findMatchingMessageIds(
			[...conversationState.messages, ...history],
			query,
		),
	);
	const current = $derived(matches[index]);

	$effect(() => {
		input?.focus();
	});

	$effect(() => {
		const state = conversationState;
		let cancelled = false;
		let pageKey = untrack(() => state.pageKey);
		void (async () => {
			try {
				for (
					let page = 0;
					pageKey !== null && page < MAX_HISTORY_PAGES && !cancelled;
					page++
				) {
					const result = await getConversation({
						conversationId: state.conversationId,
						pageKey,
					});
					if (cancelled) return;
					history.push(...result.messages);
					if (result.pageKey === pageKey) break;
					pageKey = result.pageKey;
				}
			} catch (error) {
				console.error(error);
			} finally {
				if (!cancelled) historyDone = true;
			}
		})();
		return () => {
			cancelled = true;
		};
	});

	$effect(() => {
		conversationState.search = { query, currentId: current ?? null };
	});
	$effect(() => {
		const state = conversationState;
		return () => {
			state.search = null;
		};
	});

	// Typing jumps to the newest match once the user pauses.
	$effect(() => {
		void query;
		index = 0;
		const timer = setTimeout(() => void reveal(matches[0]), 300);
		return () => clearTimeout(timer);
	});

	/** Pages older messages in until the match has a bubble to scroll to. */
	async function reveal(id: string | undefined) {
		if (id === undefined || scrollTo(id)) return;
		jumping = true;
		try {
			for (let page = 0; page < MAX_HISTORY_PAGES; page++) {
				const before = conversationState.pageKey;
				if (before === null) break;
				await conversationState.loadMore();
				await tick();
				if (scrollTo(id)) return;
				if (conversationState.pageKey === before) break;
			}
			toast.info(t("chat.conversation.navBar.search.notFound"));
		} finally {
			jumping = false;
		}
	}

	function go(next: number) {
		if (jumping || matches[next] === undefined) return;
		index = next;
		void reveal(matches[next]);
	}
</script>

<div class="flex h-full flex-1 items-center gap-0.5 ps-1 pe-2">
	<label
		class="flex h-10 flex-1 items-center gap-2 rounded-xl bg-muted px-3 ring-1 ring-border focus-within:ring-2 focus-within:ring-primary"
	>
		<MagnifyingGlassIcon class="size-4 shrink-0 text-muted-foreground" />
		<input
			bind:this={input}
			bind:value={query}
			type="text"
			enterkeyhint="search"
			autocomplete="off"
			placeholder={t("chat.conversation.navBar.search.placeholder")}
			aria-label={t("chat.conversation.navBar.search.placeholder")}
			class="min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 text-base outline-none"
			onkeydown={(event) => {
				if (event.key === "Enter") go(index + 1);
				else if (event.key === "Escape") onClose();
			}}
		/>
		{#if query.trim()}
			<span
				class="flex shrink-0 items-center gap-1.5 text-caption text-muted-foreground tabular-nums"
			>
				{#if !historyDone}<Spinner class="size-3.5" />{/if}
				{#if matches.length > 0 || historyDone}{t(
						"chat.conversation.navBar.search.counter",
						{
							current: formatInteger(
								matches.length > 0 ? index + 1 : 0,
							),
							total: formatInteger(matches.length),
						},
					)}{/if}
			</span>
		{/if}
	</label>
	<button
		type="button"
		aria-label={t("chat.conversation.navBar.search.older")}
		class="flex size-10 items-center justify-center disabled:opacity-40"
		disabled={jumping || index + 1 >= matches.length}
		onclick={() => go(index + 1)}
	>
		<CaretUpIcon size={22} />
	</button>
	<button
		type="button"
		aria-label={t("chat.conversation.navBar.search.newer")}
		class="flex size-10 items-center justify-center disabled:opacity-40"
		disabled={jumping || current === undefined || index === 0}
		onclick={() => go(index - 1)}
	>
		<CaretDownIcon size={22} />
	</button>
</div>
