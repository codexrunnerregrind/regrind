<script lang="ts">
	import Link from "#lib/components/ui/link/Link.svelte";
	import {
		type QuotedMessage,
		type TextMessage,
	} from "#lib/model/messaging/messages.ts";
	import { fitToLines } from "#lib/util/fit-to-lines.ts";
	import type { TextSegment } from "../../conversation-nav-bar/chat-search";
	import { getConversationState } from "../../conversation-state.svelte";
	import { getMessageContext, getMessageMetaContext } from "./context";
	import { messageParts } from "./message-links";
	import MessageReplyQuote from "./MessageReplyQuote.svelte";

	let {
		message,
		messageId,
		replyTo,
	}: {
		message: TextMessage["body"];
		messageId?: string;
		replyTo?: QuotedMessage | null;
	} = $props();

	const search = $derived(getConversationState()().search);
	const parts = $derived(messageParts(message.text, search?.query));
	const isCurrentMatch = $derived(
		search?.currentId === messageId &&
			parts.some((part) => part.segments.some((s) => s.match)),
	);

	const { lastInStack, isOut } = $derived(getMessageContext()());
	const { clone, setRef, adornments } = $derived(getMessageMetaContext()());

	let el: HTMLDivElement | null = $state(null);
	let textEl: HTMLSpanElement | null = $state(null);
	$effect(() => {
		setRef(el ?? null);
	});
	$effect(() => {
		// Read so an edited message is measured again.
		void parts;
		if (el === null || textEl === null) return;
		return fitToLines({ box: el, text: textEl });
	});
</script>

{#snippet marked(segments: TextSegment[])}
	{#each segments as segment, i (i)}{#if segment.match}<mark
				class={[
					"rounded-sm text-black",
					{
						"bg-yellow-400": isCurrentMatch,
						"bg-yellow-200": !isCurrentMatch,
					},
				]}>{segment.text}</mark
			>{:else}{segment.text}{/if}{/each}
{/snippet}

<div
	class={[
		"flex flex-col",
		{ "max-w-[74%]": !clone, "max-w-full": clone, "items-end": isOut },
	]}
>
	<!-- No drawn tail: the last bubble in a stack tightens its inner bottom
	     corner instead, which points the stack at its sender on its own. -->
	<div
		class={[
			"relative w-fit max-w-full shrink-0 overflow-visible rounded-bubble px-3.5 py-2.75 text-bubble/[1.45] select-text",
			{
				"pointer-coarse:select-none": !clone,
				"bg-message-bubble-in text-message-bubble-foreground": !isOut,
				"rounded-es-bubble-tail": lastInStack && !isOut,
				"bg-message-bubble-out text-message-bubble-out-foreground":
					isOut,
				"rounded-ee-bubble-tail": lastInStack && isOut,
				"ring-2 ring-yellow-400": isCurrentMatch,
			},
		]}
		bind:this={el}
	>
		{#if replyTo}
			<MessageReplyQuote {replyTo} {isOut} />
		{/if}
		<!-- `wrap-anywhere` so a pasted link with no spaces in it breaks mid-word
	     instead of setting the bubble's minimum width to the whole URL. -->
		<span
			class="wrap-anywhere whitespace-pre-wrap"
			translate="no"
			bind:this={textEl}
			data-slot="bubble-text"
			>{#each parts as { href, segments }, i (i)}{#if href}<Link
						{href}
						class="underline underline-offset-2"
						draggable="false"
						onkeydown={(event) => event.stopPropagation()}
						>{@render marked(segments)}</Link
					>{:else}{@render marked(segments)}{/if}{/each}</span
		>
		{@render adornments?.()}
	</div>
</div>
