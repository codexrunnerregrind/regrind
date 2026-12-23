<script lang="ts">
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.ts";

	let { open, dismissible }: { open: boolean; dismissible?: boolean } =
		$props();
</script>

<AlertDialog.Root {open} {dismissible}>
	<AlertDialog.Content><span></span></AlertDialog.Content>
</AlertDialog.Root>
