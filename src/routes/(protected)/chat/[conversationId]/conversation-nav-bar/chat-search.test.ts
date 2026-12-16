import { describe, expect, it } from "vitest";

import { findMatchingMessageIds, highlightSegments } from "./chat-search";

const text = (
	messageId: string,
	body: string,
	timestamp: number,
	unsent = false,
) => ({
	messageId,
	type: "Text" as const,
	body: { text: body },
	unsent,
	timestamp,
});

describe("findMatchingMessageIds", () => {
	it("matches case- and accent-insensitively, newest first", () => {
		const messages = [
			text("a", "Olá, tudo bem?", 1),
			text("b", "nothing here", 2),
			text("c", "OLA again", 3),
		];
		expect(findMatchingMessageIds(messages, "ola")).toEqual(["c", "a"]);
	});

	it("skips unsent, non-text and duplicate messages", () => {
		const messages = [
			text("a", "hello", 1, true),
			{
				messageId: "b",
				type: "Image" as const,
				body: {},
				unsent: false,
				timestamp: 2,
			},
			text("c", "hello", 3),
			text("c", "hello", 3),
		];
		expect(findMatchingMessageIds(messages as never, "hello")).toEqual([
			"c",
		]);
	});

	it("returns nothing for a blank query", () => {
		expect(findMatchingMessageIds([text("a", "hi", 1)], "  ")).toEqual([]);
	});
});

describe("highlightSegments", () => {
	it("marks every match, keeping the original accents and case", () => {
		expect(highlightSegments("Olá ola OLÁ!", "ola")).toEqual([
			{ text: "Olá", match: true },
			{ text: " ", match: false },
			{ text: "ola", match: true },
			{ text: " ", match: false },
			{ text: "OLÁ", match: true },
			{ text: "!", match: false },
		]);
	});

	it("returns null without a match or query", () => {
		expect(highlightSegments("hello", "bye")).toBeNull();
		expect(highlightSegments("hello", " ")).toBeNull();
	});
});
