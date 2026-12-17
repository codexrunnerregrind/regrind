import { isAndroidPlatform } from "#lib/platform/os.ts";
import type { CaptureKind } from "#lib/platform/camera-capture.ts";

const HOLD_MS = 450;

/**
 * A tap opens the camera; a hold runs `onHold`. Without one, Android's hold
 * records video: its capture intents take photos or video, never both.
 */
export function cameraPress(
	capture: (kind: CaptureKind) => void,
	onHold?: () => void,
) {
	const android = isAndroidPlatform();
	const hold = onHold ?? (android ? () => capture("video") : null);
	const tap = () => capture(android ? "image" : "media");
	if (hold === null) return { onclick: tap };
	let timer: ReturnType<typeof setTimeout> | undefined;
	let held = false;
	const release = () => clearTimeout(timer);
	return {
		onpointerdown: () => {
			held = false;
			timer = setTimeout(() => {
				held = true;
				hold();
			}, HOLD_MS);
		},
		onpointerup: release,
		onpointerleave: release,
		onpointercancel: release,
		oncontextmenu: (event: Event) => event.preventDefault(),
		onclick: () => {
			if (!held) tap();
			held = false;
		},
	};
}

export const cameraHint = isAndroidPlatform()
	? "Tap for photo, hold for video"
	: "Camera";
