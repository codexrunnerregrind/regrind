<script lang="ts">
	import LightningIcon from "phosphor-svelte/lib/LightningIcon";
	import { onMount } from "svelte";

	import { showErrorToast } from "#lib/api/error-toast.ts";
	import SettingsRow from "#lib/components/settings/SettingsRow.svelte";
	import { Button } from "#lib/components/ui/button/index.ts";
	import { Spinner } from "#lib/components/ui/spinner/index.ts";
	import { type PlainMessageKey, t } from "#lib/i18n/index.ts";
	import { pushFailures } from "#lib/push/error-copy.ts";
	import { PUSH_SETTING_ID } from "#lib/push/helper-notices.ts";
	import {
		cancelHelperPairing,
		followHelperState,
		type HelperState,
		helperState,
		turnOffHelper,
		turnOnHelper,
	} from "#lib/push/helper.ts";

	// Port of upstream's HelperFastModeSetting onto ReGrind's settings rows.

	type HelperAction = {
		run: () => Promise<HelperState>;
		label: PlainMessageKey;
		failure: PlainMessageKey | null;
	};

	let { initialState }: { initialState: HelperState } = $props();

	const NOTIFICATIONS_GUIDE =
		"https://opengrind.org/guides/open-grind-notifications#pair";

	const descriptionKeys = {
		notApplicable: "settings.notifications.helper.unavailable",
		unavailable: "settings.notifications.helper.unavailable",
		notInstalled: "settings.notifications.helper.notInstalled",
		off: "settings.notifications.helper.off",
		pairing: "settings.notifications.helper.pairing",
		paired: "settings.notifications.helper.paired",
		pairAgain: null,
		missing: "settings.notifications.helper.missing",
		stopped: pushFailures.relayStoppedUnverified,
		outdated: pushFailures.relayStoppedOutdated,
		damaged: pushFailures.relayStopped,
	} as const satisfies Record<HelperState, PlainMessageKey | null>;

	const turnOnAgain: HelperAction = {
		run: turnOnHelper,
		label: "settings.notifications.helper.actions.turnOnAgain",
		failure: pushFailures.enableFastMode,
	};

	const turnOff: HelperAction = {
		run: turnOffHelper,
		label: "settings.notifications.helper.actions.turnOff",
		failure: null,
	};

	const actions: Record<HelperState, HelperAction | null> = {
		notApplicable: null,
		unavailable: null,
		notInstalled: null,
		off: {
			run: turnOnHelper,
			label: "settings.notifications.helper.actions.turnOn",
			failure: pushFailures.enableFastMode,
		},
		pairing: {
			run: cancelHelperPairing,
			label: "common.actions.cancel",
			failure: null,
		},
		paired: turnOff,
		pairAgain: {
			run: turnOnHelper,
			label: "settings.notifications.helper.actions.pairAgain",
			failure: pushFailures.enableFastMode,
		},
		missing: turnOff,
		stopped: turnOnAgain,
		outdated: turnOnAgain,
		damaged: turnOnAgain,
	};

	let shown = $derived(initialState);
	let running = $state<HelperAction | null>(null);

	const description = $derived(descriptionKeys[shown]);
	const action = $derived(running ?? actions[shown]);

	onMount(() => {
		// Mounts after the page's own hash scroll, so a toast link lands here.
		if (location.hash === `#${PUSH_SETTING_ID}`)
			document
				.getElementById(PUSH_SETTING_ID)
				?.scrollIntoView({ block: "center" });
		return followHelperState((next) => {
			shown = next;
		});
	});

	async function perform(chosen: HelperAction): Promise<void> {
		if (running !== null) return;
		running = chosen;
		try {
			shown = await chosen.run();
		} catch (error) {
			showErrorToast({
				label: chosen.failure === null ? undefined : t(chosen.failure),
				error,
			});
			shown = await helperState().catch(() => shown);
		} finally {
			running = null;
		}
	}
</script>

<SettingsRow
	id={PUSH_SETTING_ID}
	title={t("settings.notifications.helper.title")}
	description={description === null ? undefined : t(description)}
	href={shown === "notInstalled" ? NOTIFICATIONS_GUIDE : undefined}
	external={shown === "notInstalled"}
	destructive={shown === "stopped" || shown === "damaged"}
>
	{#snippet icon()}
		<LightningIcon weight="fill" />
	{/snippet}
	{#snippet trailing()}
		{#if action !== null}
			<div class="flex items-center gap-2">
				{#if shown === "pairing" && running === null}
					<Spinner class="text-muted-foreground" aria-hidden="true" />
				{/if}
				<Button
					variant="outline"
					size="sm"
					disabled={running !== null}
					aria-busy={running !== null}
					onclick={() => void perform(action)}
				>
					{#if running !== null}
						<Spinner aria-hidden="true" />
					{/if}
					{t(action.label)}
				</Button>
			</div>
		{/if}
	{/snippet}
</SettingsRow>
