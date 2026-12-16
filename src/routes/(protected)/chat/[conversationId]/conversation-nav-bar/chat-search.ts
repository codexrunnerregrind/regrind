import type { ApiResponseMessage } from "#lib/model/messaging/messages.ts";

type Searchable = Pick<
	ApiResponseMessage,
	"messageId" | "type" | "body" | "unsent" | "timestamp"
>;

function fold(text: string): string {
	return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

/** Ids of the text messages containing `query`, newest first, deduplicated. */
export function findMatchingMessageIds(
	messages: Iterable<Searchable>,
	query: string,
): string[] {
	const needle = fold(query.trim());
	if (!needle) return [];
	const byId = new Map<string, Searchable>();
	for (const m of messages) {
		if (
			m.type === "Text" &&
			!m.unsent &&
			!byId.has(m.messageId) &&
			fold((m.body as { text: string }).text).includes(needle)
		)
			byId.set(m.messageId, m);
	}
	return [...byId.values()]
		.sort((a, b) => b.timestamp - a.timestamp)
		.map((m) => m.messageId);
}

export type TextSegment = { text: string; match: boolean };

/** Splits `text` around matches of `query`, or null when nothing matches. */
export function highlightSegments(
	text: string,
	query: string,
): TextSegment[] | null {
	const needle = fold(query.trim());
	if (!needle) return null;
	// starts[k]: index in `text` of the char folded char k came from.
	let folded = "";
	const starts: number[] = [];
	let at = 0;
	for (const ch of text) {
		const f = fold(ch);
		for (let k = 0; k < f.length; k++) starts.push(at);
		folded += f;
		at += ch.length;
	}
	starts.push(text.length);

	const segments: TextSegment[] = [];
	let last = 0;
	let from = 0;
	for (;;) {
		const pos = folded.indexOf(needle, from);
		if (pos === -1) break;
		from = pos + needle.length;
		const start = starts[pos]!;
		const end = starts[from]!;
		if (end <= start || start < last) continue;
		if (start > last)
			segments.push({ text: text.slice(last, start), match: false });
		segments.push({ text: text.slice(start, end), match: true });
		last = end;
	}
	if (segments.length === 0) return null;
	if (last < text.length)
		segments.push({ text: text.slice(last), match: false });
	return segments;
}
