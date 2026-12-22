import { flushSync, mount, unmount } from "svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { openExternalLink } = vi.hoisted(() => ({ openExternalLink: vi.fn() }));
vi.mock("#lib/platform/link-opener.ts", () => ({ openExternalLink }));
vi.mock("../../conversation-state.svelte", () => ({
	getConversationState: () => () => ({ search: null }),
}));
vi.mock("./context", () => ({
	getMessageContext: () => () => ({ lastInStack: true, isOut: false }),
	getMessageMetaContext: () => () => ({ clone: false, setRef: () => {} }),
}));

import TextMessage from "./TextMessage.svelte";

let component: Record<string, unknown> | undefined;

beforeEach(() => {
	// jsdom has no layout to measure.
	Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});

afterEach(() => {
	if (component) void unmount(component);
	document.body.innerHTML = "";
	openExternalLink.mockClear();
});

function render(text: string) {
	component = mount(TextMessage, {
		target: document.body,
		props: { message: { text } },
	});
	flushSync();
	return document.querySelector('[data-slot="bubble-text"]')!;
}

it("opens a tapped link outside the app", () => {
	const text = "see https://a.pt/x now";
	const bubble = render(text);
	expect(bubble.textContent).toBe(text);

	const click = new MouseEvent("click", { bubbles: true, cancelable: true });
	bubble.querySelector("a")!.dispatchEvent(click);
	expect(click.defaultPrevented).toBe(true);
	expect(openExternalLink).toHaveBeenCalledExactlyOnceWith("https://a.pt/x");
});

it("renders a message without links as plain text", () => {
	const bubble = render("hello\n  there");
	expect(bubble.textContent).toBe("hello\n  there");
	expect(bubble.querySelector("a")).toBeNull();
});
