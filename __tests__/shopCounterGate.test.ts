// Source-scan guards for the counter's two inventories sharing one gate.
//
// The screen's "today only" purchase gate and the preview sheet's `buyable`
// must both read `buyableIds` (drop ∪ counter) — a regression to `daily`
// alone would silently make every counter item unbuyable with a "Today only"
// toast. And the counter RPC must carry daily_shop's own for-sale rules
// (cost > 0, never pass_exclusive, never a hidden category), or a crewmate's
// pass reward would stand at the counter with a price it can't be sold at.

import fs from "fs";
import path from "path";

const ROOT = path.join(__dirname, "..");
const MIGRATION = path.join(
	ROOT,
	"supabase",
	"migrations",
	"20260916130000_sounder_counter_buys.sql",
);

describe("sounder_counter_buys() carries the for-sale rules", () => {
	const sql = fs.readFileSync(MIGRATION, "utf8");

	it("only priced, non-pass, placeable items; never the caller's own buys", () => {
		expect(sql).toMatch(/h\.cost\s*>\s*0/);
		expect(sql).toMatch(/NOT h\.pass_exclusive/);
		expect(sql).toMatch(/category NOT IN \('cape', 'flag', 'scarf', 'necklace'\)/);
		expect(sql).toMatch(/cm\.user_id\s*<>\s*me\.user_id/);
	});

	it("is scoped to the caller's crew and to the shop's UTC day", () => {
		expect(sql).toMatch(/me\.user_id = auth\.uid\(\)/);
		expect(sql).toMatch(/AT TIME ZONE 'utc'\)::date = \(now\(\) AT TIME ZONE 'utc'\)::date/);
	});
});
