import { describe, expect, it } from "vitest";

import { hasLinks, messageParts } from "./message-links";

const links = (text: string) =>
	messageParts(text)
		.filter((part) => part.href !== null)
		.map((part) => [part.segments.map((s) => s.text).join(""), part.href]);

describe("messageParts", () => {
	it("links a bare URL", () => {
		const url = "https://loja.meo.pt/comprar/telemoveis/xiaomi/redmi-15c";
		expect(links(url)).toEqual([[url, url]]);
	});

	it("keeps the surrounding text and spacing", () => {
		const text = "see  https://a.pt/x\nand www.b.pt, ok";
		expect(
			messageParts(text)
				.flatMap((part) => part.segments)
				.map((s) => s.text)
				.join(""),
		).toBe(text);
		expect(links(text)).toEqual([
			["https://a.pt/x", "https://a.pt/x"],
			["www.b.pt", "https://www.b.pt/"],
		]);
	});

	it.each([
		["https://a.pt/x.", "https://a.pt/x"],
		["(https://a.pt/x)", "https://a.pt/x"],
		["(https://a.pt/x).", "https://a.pt/x"],
		["https://a.pt/x_(y)", "https://a.pt/x_(y)"],
		["https://a.pt/?q=1&r=2!", "https://a.pt/?q=1&r=2"],
	])("trims what follows the link in %s", (text, url) => {
		expect(links(text)).toEqual([[url, url]]);
	});

	it.each([
		"hello",
		"https://",
		"javascript:alert(1)",
		"awww.nice.one",
		"www.",
	])("leaves %s alone", (text) => {
		expect(hasLinks(text)).toBe(false);
		expect(messageParts(text)).toEqual([
			{ href: null, segments: [{ text, match: false }] },
		]);
	});

	it("marks a search match running into a link", () => {
		expect(messageParts("go https://a.pt", "go https")).toEqual([
			{ href: null, segments: [{ text: "go ", match: true }] },
			{
				href: "https://a.pt/",
				segments: [
					{ text: "https", match: true },
					{ text: "://a.pt", match: false },
				],
			},
		]);
	});
});
