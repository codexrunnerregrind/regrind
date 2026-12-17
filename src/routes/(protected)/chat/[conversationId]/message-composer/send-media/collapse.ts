import { cubicOut } from "svelte/easing";
import type { TransitionConfig } from "svelte/transition";

import { reducedMotion } from "#lib/util/reduced-motion.ts";

/**
 * Takes the element's width (and the gap before it) along with its icon, so
 * neighbours grow into the space instead of jumping once it is gone.
 */
export function collapse(
	node: HTMLElement,
	{ gap = 0 }: { gap?: number } = {},
): TransitionConfig {
	const width = node.offsetWidth;
	return {
		duration: reducedMotion.current ? 0 : 220,
		easing: cubicOut,
		css: (t) =>
			`overflow: hidden; width: ${t * width}px; margin-inline-start: ${(t - 1) * gap}px; opacity: ${t}; transform: scale(${0.5 + 0.5 * t});`,
	};
}
