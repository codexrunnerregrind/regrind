<script lang="ts">
	import { getTags } from "#lib/api/users/tags.ts";
	import { Badge } from "#lib/components/ui/badge/index.ts";
	import { tagTextByKey } from "#lib/model/users/tags.ts";

	let { tags, ourTags = [] }: { tags: string[] | null; ourTags?: string[] } =
		$props();

	let textByKey = $state.raw(new Map<string, string>());
	$effect(() => {
		let superseded = false;
		getTags()
			.then((languages) => {
				if (!superseded) textByKey = tagTextByKey(languages);
			})
			.catch((error: unknown) =>
				console.error("Failed to load tags", error),
			);
		return () => (superseded = true);
	});
</script>

{#if tags !== null && tags.length > 0}
	<div class="mt-3.5 flex flex-wrap items-center gap-1.5">
		{#each tags as tag (tag)}
			<Badge
				variant={ourTags.includes(tag) ? "default" : "secondary"}
				class="rounded-md border-transparent px-2.75 py-1.5 text-preview font-medium"
			>
				{textByKey.get(tag) ?? tag}
			</Badge>
		{/each}
	</div>
{/if}
