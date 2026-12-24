import starter from "@/testdata/season3Farm.json";
import { parseFarm, parseVisit, parseNeighbors } from "@/utils/farm/model";

import {
	basketAt, bedStage, cropPlan, farmTime, harvestPull, nextProject, rhythmStep, ribbonFor, swipeDirection, timeLeft,
} from "@/utils/farm/rules";

describe("the farm server boundary", () => {
	test("accepts the server's first harvest and rejects unrelated or corrupt snapshots", () => {
		expect(parseFarm(starter)).toEqual(starter);
		for (const broken of [
			null, [], {}, { ...starter, season_id: "snout_season_2" },
			{ ...starter, revision: -1 }, { ...starter, revision: 0.5 },
			{ ...starter, server_now: "invalid" }, { ...starter, basket: 9 },
			{ ...starter, stock: { ...starter.stock, clover: -3 } },
			{ ...starter, beds: { clover: { ...starter.beds.clover, ready_at: "2001-01-01T00:00:00Z" } } },
			{ ...starter, fair: { best: 2, entries: 3, today: true } },
			{ ...starter, sharing: "false" }, { ...starter, decoration: "toString" },
		]) expect(parseFarm(broken)).toBeNull();
	});

	test("keeps neighbor data separate, including after malformed replies", () => {
		const friend = { id: "00000000-0000-0000-0000-000000000001", name: "Rose" };
		const visit = { name: "Rose", decoration: "none", ribbon: "blue",
			beds: { clover: "ready", moonberry: "locked" }, improvements: starter.improvements };
		expect(parseNeighbors([friend])).toEqual([friend]);
		expect(parseNeighbors([{ ...friend, id: null }])).toBeNull();
		expect(parseVisit(visit)).toEqual(visit);
		expect(parseVisit({ ...visit, beds: { clover: "mystery", moonberry: "ready" } })).toBeNull();
		expect(parseVisit(starter)).toBeNull();
	});
});

const farm = parseFarm(starter)!;
const noon = Date.parse(starter.server_now);
const hour = 3600_000;

describe("what a pig can do at Home", () => {
	test("server time controls ripeness, regardless of a phone's timezone or initial clock offset", () => {
		expect(farmTime(farm, 50, 1050)).toBe(noon + 1000);
		expect(farmTime(farm, 50, 40)).toBe(noon);
		expect(bedStage(farm, "clover", noon - 1)).toBe("growing");
		expect(bedStage(farm, "clover", noon)).toBe("ready");
		expect(bedStage(farm, "clover", noon + 300 * hour)).toBe("ready");
		expect(bedStage(farm, "moonberry", noon)).toBe("locked");
		expect(bedStage({ ...farm, harvests: 1 }, "moonberry", noon)).toBe("empty");
		expect(timeLeft(1)).toBe("1s");
		expect(timeLeft(3600_001)).toBe("1h 1m");
		expect(timeLeft(2 * hour)).toBe("2h");
	});

	test("previews only guaranteed produce, plus the optional one-unit bonus", () => {
		expect(cropPlan(farm, "clover", false)).toEqual({ minutes: 240, amount: 3 });
		expect(cropPlan(farm, "clover", true)).toEqual({ minutes: 120, amount: 4 });
		const grown = { ...farm, improvements: { ...farm.improvements, rabbit: true, glasshouse: true } };
		expect(cropPlan(grown, "clover", true)).toEqual({ minutes: 90, amount: 5 });
		expect(cropPlan(grown, "moonberry", true)).toEqual({ minutes: 330, amount: 6 });
		expect(cropPlan(grown, "moonberry", false)).toEqual({ minutes: 450, amount: 5 });
	});

	test("the basket never pays a helper bonus for an empty basket", () => {
		const helpers = { ...farm, improvements: { ...farm.improvements, duckling: true, mill: true } };
		expect(basketAt(helpers, noon + 4 * hour - 1)).toBe(0);
		expect(basketAt(helpers, noon + 4 * hour)).toBe(2);
		expect(basketAt(helpers, noon + 36 * hour)).toBe(7);
		expect(basketAt(farm, noon + 36 * hour)).toBe(3);
	});

	test("the crop follows the gesture inside its pad and Moonberries resist a pull more than Clover", () => {
		expect(harvestPull("clover", 0, 0)).toEqual({ x: 0, y: 0 });
		const light = harvestPull("clover", 48, -26);
		const heavy = harvestPull("moonberry", 48, -26);
		expect(heavy.x).toBeGreaterThan(0);
		expect(heavy.y).toBeLessThan(0);
		expect(light.x).toBeGreaterThan(heavy.x);
		expect(light.y).toBeLessThan(heavy.y);
		const far = harvestPull("clover", -1000, 1000);
		expect(far.x).toBeGreaterThanOrEqual(-28);
		expect(far.y).toBeLessThanOrEqual(10);
	});

	test("ignores tiny or diagonal motions and scores either crop's ordered gesture or accessible taps", () => {
		expect(swipeDirection(2, 4)).toBeNull();
		expect(swipeDirection(60, 61)).toBeNull();
		expect(swipeDirection(-65, -3)).toBe("left");
		expect(swipeDirection(54, -2)).toBe("right");
		expect(swipeDirection(1, -55)).toBe("up");
		expect(swipeDirection(3, 63)).toBe("down");
		expect(rhythmStep("clover", ["left", "right"])).toBe("up");
		expect(rhythmStep("clover", ["left", "right", "up"])).toBe("complete");
		expect(rhythmStep("moonberry", ["down", "left", "right", "up"])).toBe("complete");
		expect(rhythmStep("moonberry", ["up"])).toBe("miss");
	});

	test("the last crate closes a project and a Fair ribbon is personal", () => {
		expect(nextProject(11)?.name).toBe("Footbridge");
		expect(nextProject(12)?.name).toBe("Orchard");
		expect(nextProject(36)?.name).toBe("Fairground lights");
		expect(nextProject(72)).toBeNull();
		expect([0, 1, 2, 3, 4, 5, 7].map(ribbonFor)).toEqual(["none", "blue", "blue", "silver", "silver", "gold", "gold"]);
	});
});
