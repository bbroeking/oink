// The Board's rank column (utils/boardColumn.ts): lifetime until the server's
// Season 2 flip says otherwise, and every Board read follows the one cell.
import {
	DEFAULT_BOARD_COLUMN,
	applyBoardColumnForTests,
	boardColumn,
	boardIsSeasonal,
	resetBoardColumnForTests,
	sanitizeBoardColumn,
} from "@/utils/boardColumn";

describe("board column cell", () => {
	afterEach(() => resetBoardColumnForTests());

	it("boots on the lifetime column, so an unflipped server ranks exactly as before", () => {
		expect(DEFAULT_BOARD_COLUMN.column).toBe("tickles_earned");
		expect(boardColumn()).toBe("tickles_earned");
		expect(boardIsSeasonal()).toBe(false);
	});

	it("accepts only the two known columns", () => {
		expect(sanitizeBoardColumn({ column: "tickles_earned" })).toEqual({ column: "tickles_earned" });
		expect(sanitizeBoardColumn({ column: "season_tickles_earned" })).toEqual({
			column: "season_tickles_earned",
		});
		for (const bad of [null, undefined, "season_tickles_earned", [], {}, { column: "counter" }, { column: 3 }]) {
			expect(sanitizeBoardColumn(bad)).toBeNull();
		}
	});

	it("reads the season column once the server flips it", () => {
		expect(applyBoardColumnForTests({ column: "season_tickles_earned" })).toBe(true);
		expect(boardColumn()).toBe("season_tickles_earned");
		expect(boardIsSeasonal()).toBe(true);
	});
});
