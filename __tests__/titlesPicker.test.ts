// The Titles picker's two list rules (the shop-IA pass, 2026-09-17). The
// nameplate opens a searchable sheet now instead of scrolling ~3,000pt to a
// Titles footer, so the order of the list and what the search matches are the
// two things that have to be right.

import type { TitleRow } from "@/constants/title_types";
import {
	filterTitles,
	sortTitles,
	unearnedTitles,
} from "@/hooks/useTitles";

const title = (id: string, name: string): TitleRow => ({
	id,
	name,
	placement: "pre",
	description: `earned for ${name}`,
});

const ROWS = [
	title("baron", "Mud Baron"),
	title("apple", "Apple Picker"),
	title("zephyr", "Zephyr"),
];

describe("sortTitles", () => {
	it("puts the worn title first, then goes A–Z", () => {
		expect(sortTitles(ROWS, "zephyr").map((r) => r.id)).toEqual([
			"zephyr",
			"apple",
			"baron",
		]);
	});

	it("is plain A–Z when nothing is worn", () => {
		expect(sortTitles(ROWS, null).map((r) => r.id)).toEqual([
			"apple",
			"baron",
			"zephyr",
		]);
	});

	it("leaves the rows it was handed alone", () => {
		const before = ROWS.map((r) => r.id);
		sortTitles(ROWS, "zephyr");
		expect(ROWS.map((r) => r.id)).toEqual(before);
	});
});

describe("filterTitles", () => {
	it("matches the name, whatever the case", () => {
		expect(filterTitles(ROWS, "mud").map((r) => r.id)).toEqual(["baron"]);
		expect(filterTitles(ROWS, "  BARON ").map((r) => r.id)).toEqual(["baron"]);
	});

	it("does not search the how-earned line", () => {
		expect(filterTitles(ROWS, "earned for")).toEqual([]);
	});

	it("hands everything back for an empty search", () => {
		expect(filterTitles(ROWS, "   ")).toHaveLength(3);
	});
});

describe("unearnedTitles", () => {
	it("is the board minus what is already yours", () => {
		expect(
			unearnedTitles(ROWS, [title("apple", "Apple Picker")]).map((r) => r.id),
		).toEqual(["baron", "zephyr"]);
	});
});
