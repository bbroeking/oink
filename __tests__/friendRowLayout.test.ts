// The friend row's width tiers, and the geometry of the actions panel.
//
// The row's actions live in ONE anchored panel the "…" trigger opens — five
// cells sliding over the name column — so a narrow phone does not get a
// different GRID, it gets a tighter type tier. Two tiers, one boundary, and the
// state line is the thing that yields.
//
// The second half of this file is the overflow proof. Flex lays the cells out;
// `actionPanelGeometry` is the same sum written down, so the numbers the styles
// imply can be asserted rather than eyeballed on a screenshot.

import {
	ACTION_CELL_TIER,
	ACTION_PANEL_CELLS,
	ACTION_PANEL_CHROME,
	ACTION_PANEL_INSETS,
	ACTION_ROW_HEIGHT,
	PHONE_NARROW_MAX,
	PHONE_WIDE_MIN,
	ROW_MIN_H,
	actionCellTier,
	actionPanelGeometry,
	ACTION_PANEL_TRAVEL,
	rowDensity,
} from "@/constants/layoutBreakpoints";
import { SPACE, TAP_MIN, TYPE } from "@/constants/theme";

const sum = (parts: readonly number[]) => parts.reduce((a, b) => a + b, 0);

describe("friend-row width tiers", () => {
	test.each([
		[320, "narrow"], // iPhone SE (1st gen)
		[375, "narrow"], // SE 2/3, 13 mini
		[389, "narrow"], // the last narrow point
		[390, "regular"], // iPhone 14 / 15 / 16
		[393, "regular"],
		[430, "regular"], // Pro Max — same tier, the panel never changes shape
		[744, "regular"], // iPad mini in a phone-shaped layout
	])("%ipt is the %s tier", (width, density) => {
		expect(rowDensity(width)).toBe(density);
	});

	test("the boundary is exclusive on the narrow side", () => {
		expect(rowDensity(PHONE_NARROW_MAX - 1)).toBe("narrow");
		expect(rowDensity(PHONE_NARROW_MAX)).toBe("regular");
		expect(PHONE_WIDE_MIN).toBeGreaterThan(PHONE_NARROW_MAX);
	});

	test("narrow shrinks the glyph, never the label's role", () => {
		const narrow = actionCellTier(375);
		expect(narrow).toEqual(ACTION_CELL_TIER.narrow);
		expect(narrow.glyph).toBe(18);
		// The tracked-caps role is retired from the cells: on a five-letter word
		// its 1.6pt tracking costs more width than the smaller glyph saves, and
		// the cells no longer shrink type to fit. (2026-09-14)
		expect(narrow.labelRole).toBe("label");
	});

	test("regular carries the same label role and the 20pt glyph", () => {
		const regular = actionCellTier(393);
		expect(regular).toEqual(ACTION_CELL_TIER.regular);
		expect(regular.labelRole).toBe("label");
		expect(regular.glyph).toBe(20);
	});

	test("both tiers speak in one role, so a cell never restyles mid-list", () => {
		expect(ACTION_CELL_TIER.narrow.labelRole).toBe(
			ACTION_CELL_TIER.regular.labelRole
		);
	});

	test("the tier only ever gets bigger as the window does", () => {
		let last = 0;
		for (let width = 280; width <= 900; width += 1) {
			const glyph = actionCellTier(width).glyph;
			expect(glyph).toBeGreaterThanOrEqual(last);
			last = glyph;
		}
	});
});

describe("the actions panel cannot overflow", () => {
	test("five cells still clear the tap floor on the narrowest phone", () => {
		// 375pt is the narrowest supported iPhone (SE 2/3, 13 mini).
		expect(actionPanelGeometry(375).cellWidth).toBeGreaterThanOrEqual(TAP_MIN);
		// 393pt is the 14/15/16 body, and 430 the Pro Max.
		expect(actionPanelGeometry(393).cellWidth).toBeGreaterThanOrEqual(TAP_MIN);
		expect(actionPanelGeometry(430).cellWidth).toBeGreaterThanOrEqual(TAP_MIN);
	});

	test("a cell only ever gets wider as the window does", () => {
		let lastCell = 0;
		let lastPanel = 0;
		for (let width = 320; width <= 900; width += 1) {
			const { panelWidth, cellWidth } = actionPanelGeometry(width);
			expect(cellWidth).toBeGreaterThanOrEqual(lastCell);
			expect(panelWidth).toBeGreaterThanOrEqual(lastPanel);
			lastCell = cellWidth;
			lastPanel = panelWidth;
		}
	});

	test("the panel width is the window less every edge outside a cell", () => {
		const outside = sum([
			...ACTION_PANEL_CHROME.pageGutter,
			...ACTION_PANEL_CHROME.rowBorder,
			...ACTION_PANEL_CHROME.panelInset,
			...ACTION_PANEL_CHROME.triggerClearance,
		]);
		expect(actionPanelGeometry(393).panelWidth).toBe(393 - outside);
		// Five cells plus four gaps fill the panel's inside exactly.
		const { panelWidth, cellWidth } = actionPanelGeometry(393);
		const inside = sum([
			...ACTION_PANEL_CHROME.panelBorder,
			...ACTION_PANEL_CHROME.panelPad,
		]);
		expect(
			cellWidth * ACTION_PANEL_CELLS + sum(ACTION_PANEL_CHROME.cellGaps)
		).toBeCloseTo(panelWidth - inside, 5);
	});

	test("the insets the styles spend are the insets the sum assumes", () => {
		expect(ACTION_PANEL_INSETS.left + ACTION_PANEL_INSETS.right).toBe(
			sum([
				...ACTION_PANEL_CHROME.panelInset,
				...ACTION_PANEL_CHROME.triggerClearance,
			])
		);
		// The right inset has to clear the 44pt trigger, or the panel would
		// slide over the control that opened it.
		expect(ACTION_PANEL_INSETS.right).toBeGreaterThan(TAP_MIN);
		// Top and bottom are one step shallower than the sides: the panel fills
		// the row it covers, which is what keeps the row at 179's height.
		expect(ACTION_PANEL_INSETS.top).toBe(SPACE.xs);
		expect(ACTION_PANEL_INSETS.bottom).toBe(SPACE.xs);
		expect(ACTION_PANEL_INSETS.top).toBeLessThan(ACTION_PANEL_CHROME.panelInset[0]);
	});

	test("the slide's travel stops short of the trigger, so nothing is ever clipped", () => {
		expect(ACTION_PANEL_TRAVEL).toBeGreaterThan(0);
		expect(ACTION_PANEL_TRAVEL).toBeLessThan(ACTION_PANEL_INSETS.right);
	});

	test("a cell's label box is what the tier's role is chosen against", () => {
		// 375pt is the narrowest supported iPhone. 39.8pt is the box every cell
		// label has to fit inside at full size — the number the `label` role was
		// measured against when the cells stopped shrinking type to fit.
		expect(actionPanelGeometry(375).cellContentWidth).toBeCloseTo(39.8, 5);
		// It is the cell less its own outline and pad, never a second number.
		const { cellWidth, cellContentWidth } = actionPanelGeometry(393);
		expect(cellWidth - cellContentWidth).toBe(
			sum([
				...ACTION_PANEL_CHROME.cellBorder,
				...ACTION_PANEL_CHROME.cellPad,
			])
		);
	});

	test("the row's floor fits the tallest cell the panel can hold", () => {
		const parts = Object.values(ACTION_ROW_HEIGHT).flatMap((p) => [...p]);
		expect(ROW_MIN_H).toBeGreaterThanOrEqual(sum(parts));
		// The cell's stack is art over label — no state line on either tier, so
		// the floor stays near build 179's ledger row rather than a card's.
		expect(ACTION_ROW_HEIGHT.cellContent).toContain(
			ACTION_CELL_TIER.regular.glyph
		);
		expect(ACTION_ROW_HEIGHT.cellContent).toContain(TYPE.label.lineHeight);
		expect(ACTION_ROW_HEIGHT.cellContent).not.toContain(TYPE.kicker.lineHeight);
		expect(ROW_MIN_H).toBeLessThanOrEqual(80);
	});
});
