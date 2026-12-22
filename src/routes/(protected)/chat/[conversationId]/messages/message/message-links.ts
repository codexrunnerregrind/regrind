import {
	highlightSegments,
	type TextSegment,
} from "../../conversation-nav-bar/chat-search.ts";

const URL_LIKE = /\b(?:https?:\/\/|www\.[^\s.]+\.)[^\s<>"]+/gi;
const TRAILING = /[.,;:!?'"*_~…”’»]$/;
const BRACKETS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

export type MessagePart = { href: string | null; segments: TextSegment[] };

// Drops sentence punctuation and any closing bracket opened before the link.
function trimEnd(url: string): string {
	for (;;) {
		const last = url.at(-1) ?? "";
		const open = BRACKETS[last];
		const unbalanced =
			open !== undefined &&
			url.split(last).length > url.split(open).length;
		if (!unbalanced && !TRAILING.test(url)) return url;
		url = url.slice(0, -1);
	}
}

function toHref(url: string): string | null {
	try {
		return new URL(/^https?:/i.test(url) ? url : `https://${url}`).href;
	} catch {
		return null;
	}
}

function findLinks(text: string) {
	const links: { start: number; end: number; href: string }[] = [];
	for (const match of text.matchAll(URL_LIKE)) {
		const url = trimEnd(match[0]);
		const href = toHref(url);
		if (href !== null)
			links.push({
				start: match.index,
				end: match.index + url.length,
				href,
			});
	}
	return links;
}

export function hasLinks(text: string): boolean {
	return findLinks(text).length > 0;
}

function sliceSegments(
	segments: TextSegment[],
	start: number,
	end: number,
): TextSegment[] {
	const sliced: TextSegment[] = [];
	let at = 0;
	for (const { text, match } of segments) {
		const piece = text.slice(
			Math.max(start - at, 0),
			Math.max(end - at, 0),
		);
		if (piece) sliced.push({ text: piece, match });
		at += text.length;
	}
	return sliced;
}

/** Splits a message into links and plain text, with `query` matches marked. */
export function messageParts(text: string, query = ""): MessagePart[] {
	const segments = highlightSegments(text, query) ?? [{ text, match: false }];
	const parts: MessagePart[] = [];
	const push = (start: number, end: number, href: string | null) => {
		if (end > start)
			parts.push({ href, segments: sliceSegments(segments, start, end) });
	};
	let last = 0;
	for (const { start, end, href } of findLinks(text)) {
		push(last, start, null);
		push(start, end, href);
		last = end;
	}
	push(last, text.length, null);
	return parts;
}
