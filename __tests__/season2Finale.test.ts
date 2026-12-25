import { season2Finale, transitionKey } from "@/utils/season2Finale";

const s3 = { ok: true, season_id: "snout_season_3", kinds: ["tickle_bank"] };
const grants = {
	ok: true, finished: true, xp: 3000, eligible: true, granted: true,
	title_ids: ["feast_finisher", "feast_companion", "feast_finisher", "other"],
};

test("shows each permanent, actually granted title once and in order", () => {
	expect(season2Finale(grants, s3)).toEqual({
		titles: ["Feast Companion", "Feast Finisher"], reset: true,
	});
	expect(season2Finale({ ...grants, title_ids: ["feast_companion"] }, null))
		.toEqual({ titles: ["Feast Companion"], reset: false });
});

test("a fresh pig or incomplete receipt never gets invented titles or reset copy", () => {
	for (const receipt of [null, {}, { ...grants, ok: false }, { ...grants, granted: false },
		{ ...grants, title_ids: null }, { ...grants, title_ids: [] }]) {
		expect(season2Finale(receipt, null)).toEqual({ titles: [], reset: false });
	}
	for (const reset of [null, [], { ...s3, season_id: "snout_season_2" }, { ...s3, ok: false },
		{ ...s3, kinds: ["snouts"] }, { ...s3, kinds: "tickle_bank" }]) {
		expect(season2Finale(null, reset).reset).toBe(false);
	}
	expect(transitionKey("first")).not.toEqual(transitionKey("second"));
});
