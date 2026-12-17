<script lang="ts">
	import VideoCameraIcon from "phosphor-svelte/lib/VideoCameraIcon";
	import XIcon from "phosphor-svelte/lib/XIcon";

	import { Skeleton } from "#lib/components/ui/skeleton/index.ts";
	import { formatMediaDuration } from "#lib/util/format-time.ts";
	import type { OfferedMedia } from "./send-media-offer.svelte";

	let {
		item,
		current,
		onclick,
		onRemove = null,
	}: {
		item: OfferedMedia;
		current: boolean;
		onclick: () => void;
		/** Shown on the current tile only. */
		onRemove?: (() => void) | null;
	} = $props();

	const duration = $derived(
		item.inspection.durationMs === undefined
			? null
			: formatMediaDuration(item.inspection.durationMs / 1000),
	);
</script>

<div class="relative shrink-0">
	<button
		type="button"
		aria-label={item.inspection.kind === "video" ? "Video" : "Photo"}
		aria-current={current}
		class={[
			"relative block size-12 cursor-pointer overflow-hidden rounded-xl bg-white/10 transition",
			{
				"ring-2 ring-primary ring-offset-2 ring-offset-black": current,
				"opacity-50 hover:opacity-80": !current,
			},
		]}
		{onclick}
	>
		{#if item.preview !== null}
			<img
				src={item.preview.dataUrl}
				alt=""
				class="size-full object-cover"
			/>
		{:else if item.previewing}
			<Skeleton class="size-full rounded-none" />
		{:else}
			<span
				class="flex size-full items-center justify-center text-white/70"
			>
				<VideoCameraIcon weight="fill" class="size-5" />
			</span>
		{/if}
		{#if duration !== null}
			<span
				class="absolute inset-x-0 bottom-0 bg-black/60 text-center text-2xs text-white tabular-nums"
			>
				{duration}
			</span>
		{/if}
	</button>
	{#if current && onRemove !== null}
		<button
			type="button"
			aria-label="Remove"
			class="absolute -top-1.5 -right-1.5 flex size-5 cursor-pointer items-center justify-center rounded-full bg-white text-black ring-2 ring-black"
			onclick={onRemove}
		>
			<XIcon weight="bold" class="size-3" />
		</button>
	{/if}
</div>
