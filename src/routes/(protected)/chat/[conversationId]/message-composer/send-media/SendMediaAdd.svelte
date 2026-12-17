<script lang="ts">
	import CameraIcon from "phosphor-svelte/lib/CameraIcon";
	import ImagesIcon from "phosphor-svelte/lib/ImagesIcon";

	import type { CaptureKind } from "#lib/platform/camera-capture.ts";
	import { cameraHint, cameraPress } from "./camera-press";

	let {
		onCapture,
		onGallery,
	}: {
		/** Runs inside the tap, which the camera input needs. */
		onCapture: (kind: CaptureKind) => void;
		onGallery: () => void;
	} = $props();

	const half =
		"flex size-12 cursor-pointer items-center justify-center text-white/80 select-none hover:bg-white/10 hover:text-white [-webkit-touch-callout:none]";
</script>

<div
	data-slot="send-media-add"
	class="flex shrink-0 items-center divide-x divide-white/15 overflow-hidden rounded-xl bg-white/10"
>
	<button
		type="button"
		aria-label={cameraHint}
		title={cameraHint}
		class={half}
		{...cameraPress(onCapture)}
	>
		<CameraIcon class="size-5" />
	</button>
	<button type="button" aria-label="Gallery" class={half} onclick={onGallery}>
		<ImagesIcon class="size-5" />
	</button>
</div>
