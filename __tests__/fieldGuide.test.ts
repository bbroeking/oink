// The Field Guide (spec 16) — covers the page-id whitelist, the pure
// unlock-state derivation (local ∪ server, whitelist-filtered, shelf order),
// the client observe lifecycle (idempotent and fail-soft), the
// config-fed value numbers (sanitizer + propagation + defaults), and — the
// founder-critical one — the feeding-windows value line RECOMPUTING when the
// schedule config shifts. The util lazy-requires AsyncStorage + rpc, mocked at
// the module boundary (same style as feedingConfig.test.ts).

const mockGetItem = jest.fn();
const mockSetItem = jest.fn();
jest.mock("@react-native-async-storage/async-storage", () => ({
	__esModule: true,
	default: {
		getItem: (...a: unknown[]) => mockGetItem(...a),
		setItem: (...a: unknown[]) => mockSetItem(...a),
	},
}));
const mockRpc = jest.fn();
jest.mock("../utils/rpc", () => ({ rpc: (...a: unknown[]) => mockRpc(...a) }));

import {
	FIELD_GUIDE_PAGE_IDS,
	isFieldGuidePageId,
	deriveUnlockedPages,
	observeFieldGuide,
	observeSnouts,
	setFieldGuideUser,
	unlockedPages,
	resetFieldGuideForTests,
} from "../utils/fieldGuide";
import {
	DEFAULT_FIELD_GUIDE_NUMBERS,
	sanitizeFieldGuideNumbers,
	applyFieldGuideNumbers,
	fieldGuideNumbers,
	feedingWindowsLine,
	resetFieldGuideNumbersForTests,
} from "../utils/fieldGuideConfig";
import {
	DEFAULT_FEEDING_SCHEDULE,
	applyFeedingSchedule,
	resetFeedingScheduleForTests,
} from "../utils/feedingConfig";
import { EXCHANGE_PRICES } from "../constants/dig";

beforeEach(() => {
	resetFieldGuideForTests();
	resetFieldGuideNumbersForTests();
	resetFeedingScheduleForTests();
	mockRpc.mockReset();
	mockGetItem.mockReset();
	mockSetItem.mockReset();
});

describe("page-id whitelist", () => {
	it("has the 8 v1 pages plus the Satchel, the Trader and the Pen, Echo deliberately absent", () => {
		expect(FIELD_GUIDE_PAGE_IDS).toHaveLength(11);
		expect(FIELD_GUIDE_PAGE_IDS[FIELD_GUIDE_PAGE_IDS.length - 3]).toBe("satchel");
		expect(FIELD_GUIDE_PAGE_IDS[FIELD_GUIDE_PAGE_IDS.length - 2]).toBe("trader");
		expect(FIELD_GUIDE_PAGE_IDS[FIELD_GUIDE_PAGE_IDS.length - 1]).toBe("pen");
		expect(FIELD_GUIDE_PAGE_IDS).not.toContain("echo");
	});

	it("accepts every whitelisted id and rejects junk", () => {
		for (const id of FIELD_GUIDE_PAGE_IDS) expect(isFieldGuidePageId(id)).toBe(true);
		expect(isFieldGuidePageId("echo")).toBe(false);
		expect(isFieldGuidePageId("")).toBe(false);
		expect(isFieldGuidePageId(null)).toBe(false);
		expect(isFieldGuidePageId(42)).toBe(false);
	});
});

describe("the Pen page", () => {
	it("draws its hours from the live errand tuning", () => {
		const { penLine, FIELD_GUIDE_ENTRIES } = require("../constants/fieldGuide");
		const entry = FIELD_GUIDE_ENTRIES.find((e: { id: string }) => e.id === "pen");
		expect(entry?.glyph).toBe("signPen");
		expect(penLine()).toBe(
			"Send a pig to look for a Find, usually the one a friend's pig is hoping for. Back in about 4h, with it or without it; give it or keep it. One errand a day per pig.",
		);
	});
});

describe("the Satchel page", () => {
	it("draws its value line from the live satchel tuning", () => {
		const { satchelLine, FIELD_GUIDE_ENTRIES } = require("../constants/fieldGuide");
		const entry = FIELD_GUIDE_ENTRIES.find((e: { id: string }) => e.id === "satchel");
		expect(entry?.glyph).toBe("digBag");
		expect(satchelLine()).toBe(
			"Holds every find you carry home. Hand a friend's pig what it's hoping for and take one of 3 things back. Once a day per friend, and never for sale.",
		);
	});
});

describe("deriveUnlockedPages", () => {
	it("unions local + server, drops off-whitelist ids, returns shelf order", () => {
		const out = deriveUnlockedPages(
			["snouts", "truffle", "bogus"],
			["exchange", "snouts", "echo"]
		);
		// shelf order is truffle(0) < snouts(5) < exchange(6)
		expect(out).toEqual(["truffle", "snouts", "exchange"]);
	});

	it("null server (unpushed/offline) leaves the local mirror standing", () => {
		expect(deriveUnlockedPages(["trough"], null)).toEqual(["trough"]);
	});

	it("empty everything is empty", () => {
		expect(deriveUnlockedPages([], null)).toEqual([]);
	});
});

describe("observe", () => {
	it("first observe unlocks quietly and fires the RPC once", async () => {
		await observeFieldGuide("truffle");
		expect(unlockedPages()).toEqual(["truffle"]);
		expect(mockRpc).toHaveBeenCalledWith("unlock_field_guide_page", {
			p_page: "truffle",
		});
		expect(mockRpc).toHaveBeenCalledTimes(1);
	});

	it("a repeat observe is a no-op — no second RPC", async () => {
		await observeFieldGuide("snouts");
		await observeFieldGuide("snouts");
		expect(mockRpc).toHaveBeenCalledTimes(1);
		expect(unlockedPages()).toEqual(["snouts"]);
	});

	it("ignores an off-whitelist id entirely", async () => {
		await observeFieldGuide("echo" as never);
		expect(unlockedPages()).toEqual([]);
		expect(mockRpc).not.toHaveBeenCalled();
	});

	it("unlocks Snouts quietly for a veteran", async () => {
		await observeSnouts(101);
		expect(unlockedPages()).toEqual(["snouts"]);
	});

	it("unlocks Snouts quietly for a new player", async () => {
		await observeSnouts(100);
		expect(unlockedPages()).toEqual(["snouts"]);
	});

	it("skips all RPCs on cold-start observeSnouts when AsyncStorage already holds snouts", async () => {
		mockGetItem.mockResolvedValueOnce(JSON.stringify(["snouts"]));
		await observeSnouts(1);
		expect(unlockedPages()).toEqual(["snouts"]);
		expect(mockRpc).not.toHaveBeenCalled();
	});

	it("hydrates before observeFieldGuide so cold-start rituals never clobber cached pages or re-fire RPC", async () => {
		mockGetItem.mockResolvedValueOnce(
			JSON.stringify(["snouts", "truffle", "rituals"]),
		);
		await observeFieldGuide("rituals");
		expect(unlockedPages()).toEqual(["truffle", "rituals", "snouts"]);
		expect(mockRpc).not.toHaveBeenCalled();
		expect(mockSetItem).not.toHaveBeenCalled();
	});

	it("preserves previously cached pages when unlocking a new page on cold start", async () => {
		mockGetItem.mockResolvedValueOnce(JSON.stringify(["snouts", "truffle"]));
		await observeFieldGuide("exchange");
		expect(unlockedPages()).toEqual(["truffle", "snouts", "exchange"]);
		expect(mockSetItem).toHaveBeenCalledWith(
			"field_guide_unlocks_v2",
			JSON.stringify(["truffle", "snouts", "exchange"]),
		);
		expect(mockRpc).toHaveBeenCalledTimes(1);
		expect(mockRpc).toHaveBeenCalledWith("unlock_field_guide_page", {
			p_page: "exchange",
		});
	});

	it("isolates cache and unlocks across account switches", async () => {
		mockGetItem.mockResolvedValue(null);
		setFieldGuideUser("user-a");
		await observeSnouts(1);
		expect(mockSetItem).toHaveBeenCalledWith(
			"field_guide_unlocks_v2:user-a",
			JSON.stringify(["snouts"]),
		);
		expect(mockRpc).toHaveBeenCalledTimes(1);

		setFieldGuideUser(null);
		expect(unlockedPages()).toEqual([]);

		setFieldGuideUser("user-b");
		await observeSnouts(1);
		expect(mockSetItem).toHaveBeenCalledWith(
			"field_guide_unlocks_v2:user-b",
			JSON.stringify(["snouts"]),
		);
		expect(mockRpc).toHaveBeenCalledTimes(2);
	});

	it("does not fetch home stats when the lifetime total is unknown", async () => {
		await observeSnouts(null);
		expect(unlockedPages()).toEqual(["snouts"]);
		expect(mockRpc).not.toHaveBeenCalledWith("home_stats");
	});
});

describe("config-fed value numbers", () => {
	it("the Exchange floor default is the cheapest tier price", () => {
		expect(DEFAULT_FIELD_GUIDE_NUMBERS.exchangeMinPrice).toBe(
			Math.min(...Object.values(EXCHANGE_PRICES))
		);
	});

	it("sanitizer keeps defaults for missing/out-of-bounds fields", () => {
		const out = sanitizeFieldGuideNumbers({
			lucky_daily_count: 24,
			lucky_payout: 0, // rejected → default
			trough_seed_pct: -5, // rejected → default
		});
		expect(out.luckyDailyCount).toBe(24);
		expect(out.luckyPayout).toBe(DEFAULT_FIELD_GUIDE_NUMBERS.luckyPayout);
		expect(out.troughSeedPct).toBe(DEFAULT_FIELD_GUIDE_NUMBERS.troughSeedPct);
	});

	it("malformed row falls back wholesale", () => {
		expect(sanitizeFieldGuideNumbers(null)).toBe(DEFAULT_FIELD_GUIDE_NUMBERS);
		expect(sanitizeFieldGuideNumbers("nope")).toBe(DEFAULT_FIELD_GUIDE_NUMBERS);
	});

	it("apply propagates a changed set into fieldGuideNumbers()", () => {
		expect(applyFieldGuideNumbers({ ...DEFAULT_FIELD_GUIDE_NUMBERS })).toBe(false);
		const changed = applyFieldGuideNumbers({
			...DEFAULT_FIELD_GUIDE_NUMBERS,
			exchangeMinPrice: 40,
		});
		expect(changed).toBe(true);
		expect(fieldGuideNumbers().exchangeMinPrice).toBe(40);
	});
});

describe("feeding-windows value line recomputes with the schedule", () => {
	it("computes from the compiled default schedule", () => {
		// 8h windows → 3 feedings/day; 4h open head.
		expect(DEFAULT_FEEDING_SCHEDULE.windowSecs).toBe(28800);
		expect(feedingWindowsLine()).toBe(
			"3 feedings a day, each open only its first 4h."
		);
	});

	it("self-updates when the schedule config shifts", () => {
		const before = feedingWindowsLine();
		// Shift to 6h windows with a 3h open head → 4 feedings/day, 3h open.
		applyFeedingSchedule({ windowSecs: 21600, openSecs: 10800, offsetSecs: 0 });
		const after = feedingWindowsLine();
		expect(after).not.toBe(before);
		expect(after).toBe("4 feedings a day, each open only its first 3h.");
	});
});
