<script lang="ts">
	import CameraIcon from "phosphor-svelte/lib/CameraIcon";

	import ComposerButton from "#lib/components/shared/ComposerButton.svelte";
	import type { CaptureKind } from "#lib/platform/camera-capture.ts";
	import { dropKeyboard, keepKeyboard } from "../keep-keyboard";
	import { getMessageComposerContext } from "../message-composer-context.svelte";
	import { cameraPress } from "./camera-press";
	import { collapse } from "./collapse";
	import { getSendMediaOffer } from "./send-media-offer.svelte";
	import { captureToSend, pickToSend } from "./send-now";

	const composer = getMessageComposerContext();
	const offer = getSendMediaOffer();
	const { disabled } = $derived(composer());

	const press = cameraPress(
		(kind: CaptureKind) => {
			dropKeyboard();
			void captureToSend({
				offer,
				conversationId: composer().conversationId,
				kind,
			});
		},
		() => {
			dropKeyboard();
			void pickToSend({
				offer,
				conversationId: composer().conversationId,
			});
		},
	);
</script>

<div
	data-slot="composer-camera-trigger"
	class={["shrink-0", { "pointer-events-none": disabled }]}
	transition:collapse={{ gap: 8 }}
>
	<ComposerButton
		aria-label="Camera, hold for gallery"
		class="select-none [-webkit-touch-callout:none]"
		{...press}
		onpointerdown={(event: PointerEvent) => {
			keepKeyboard(event);
			press.onpointerdown?.();
		}}
		onmousedown={keepKeyboard}
		{disabled}
	>
		{#snippet icon({ ...props })}
			<CameraIcon {...props} class="size-5.5" />
		{/snippet}
	</ComposerButton>
</div>
