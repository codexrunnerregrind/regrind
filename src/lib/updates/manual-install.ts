import { isPlayBuild } from "#lib/platform/store.ts";
import {
	COMPONENT_REPO,
	type ComponentKey,
	GOOGLE_OAUTH_COMPONENT,
} from "./components";

const MANUAL_INSTALL = {
	[GOOGLE_OAUTH_COMPONENT]: {
		releases: `${COMPONENT_REPO[GOOGLE_OAUTH_COMPONENT]}/releases#install`,
		guide: "https://opengrind.org/guides/sign-in-with-google#android",
	},
} as const;

export function manualInstallHref(addon: keyof typeof MANUAL_INSTALL): string {
	const { releases, guide } = MANUAL_INSTALL[addon];
	return isPlayBuild() ? guide : releases;
}

export function releasePageHref({
	component,
	tag,
}: {
	component: ComponentKey;
	tag: string | null;
}): string {
	const releases = `${COMPONENT_REPO[component]}/releases`;
	return tag ? `${releases}/tag/${tag}` : releases;
}
