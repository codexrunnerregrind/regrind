<script lang="ts">
	import { conversationIdFor } from "#lib/chat/conversation-id.ts";
	import Button from "#lib/components/ui/button/button.svelte";
	import { t } from "#lib/i18n/index.ts";

	let {
		profileId,
		ourProfileId,
	}: { profileId: number; ourProfileId: number } = $props();

	const conversationId = $derived(
		conversationIdFor({ profileId, ourProfileId }),
	);
</script>

<!-- Mirrors the media viewer's reply field: a 44pt pill on the muted fill, its
     label sitting where a placeholder would. Not a real input — tapping it opens
     the conversation, where the message is actually written. -->
<Button
	variant="ghost"
	size="lg"
	class="h-11 min-w-0 flex-1 justify-start rounded-composer bg-muted px-4.5 hover:bg-muted"
	href="/chat/{conversationId}"
>
	<span class="truncate text-sm font-normal text-ink3"
		>{t("common.chat.writeMessage")}</span
	>
</Button>
