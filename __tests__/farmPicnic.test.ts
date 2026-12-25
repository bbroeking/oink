import { GUEST_IDS, parseFarm } from "@/utils/farm/model";
import { guestNotes, guestbookProgress } from "@/utils/farm/guestbook";
import { closingTime, farmClock, picnic, remainingPicnics, ticklesToFinish } from "@/utils/farm/picnic";
import starter from "@/testdata/season3Farm.json";
import book from "@/testdata/season3Guestbook.json";

const welcome = { ...starter, guestbook: book };

test("UTC picnic opportunities stop at the exclusive end, including a partial last day", () => {
	const start = parseFarm(welcome)!;
	const close = "2027-02-02T00:00:00Z";
	const extra = "2027-02-02T00:00:01Z";
	const served = {
		...start, fair: { today: true, best: 1, entries: 1 },
		guestbook: { ...book, last: "pip", visits: { ...book.visits, pip: 1 } },
	};
	expect(parseFarm({ ...served, season_ends_at: close })).not.toBeNull();
	expect(parseFarm({ ...served, season_ends_at: extra })).toBeNull();
	const planned = { ...served, guestbook: { ...served.guestbook, reopens_at: close } };
	expect(parseFarm({ ...planned, season_ends_at: close })).toBeNull();
	expect(parseFarm({ ...planned, season_ends_at: extra })).not.toBeNull();
	expect(parseFarm({ ...start, season_ends_at: "bad" })).toBeNull();
	expect(parseFarm({ ...start, season_ends_at: start.server_now })).toBeNull();
	expect(remainingPicnics({ ...start, season_ends_at: close })).toBe(1);
	expect(remainingPicnics({ ...start, fair: served.fair, season_ends_at: close })).toBe(0);
	expect(remainingPicnics({ ...start, season_ends_at: extra })).toBe(2);
	expect(remainingPicnics({ ...start, season_ends_at: "2027-03-29T00:00:00Z" })).toBe(56);
});

test("the farm accepts a guestbook or an older farm, but rejects broken meals and invented signatures", () => {
	expect(parseFarm(welcome)).toEqual(welcome);
	expect(parseFarm(starter)?.guestbook).toBeUndefined();
	for (const corrupt of [
		null, { offers: {} }, { plan: "fern" }, { plan: "toString" },
		{ visits: { ...book.visits, pip: 0.25 } }, { visits: { ...book.visits, fern: -1 } },
		{ visits: { pip: 1 } }, { last: "pip" }, { last: "constructor" },
		{ offers: { ...book.offers, clover: "luna" } },
		{ offers: { ...book.offers, moonberry: "toString" } },
		{ reopens_at: "2027-02-02T00:00:00Z" },
	]) {
		expect(parseFarm({ ...welcome, guestbook: corrupt === null ? null : { ...book, ...corrupt } })).toBeNull();
	}
});

test("the next picnic always points to a playable step, including locked roots and a two-ingredient tray", () => {
	const start = parseFarm(welcome)!;
	const guests = start.guestbook!;
	const now = Date.parse(starter.server_now);
	expect(picnic(start, guests, now, "moonberry")).toMatchObject({ guest: "luna", next: "clover", action: "Harvest Clover" });
	const empty = { ...start, harvests: 1, beds: {}, stock: { ...start.stock, clover: 0 } };
	expect(picnic(empty, guests, now, "mixed")).toMatchObject({ guest: "dot", next: "clover", ready: false });
	const sprout = { ...starter.beds.clover, ready_at: "2027-02-01T16:00:00Z" };
	const growing = { ...empty, beds: { clover: sprout } };
	expect(picnic(growing, guests, now, "mixed")).toMatchObject({ next: "moonberry", action: "Tend Moonberry" });
	expect(picnic(growing, guests, now)).toMatchObject({ stage: "growing", next: "fair", ready: false });
	expect(picnic(growing, guests, now + 4 * 3600_000)).toMatchObject({ next: "clover", action: "Harvest Clover" });
	const ripe = { ...growing, beds: { ...growing.beds, moonberry: starter.beds.clover } };
	expect(picnic(ripe, guests, now, "mixed").next).toBe("moonberry");
	const stocked = { ...empty, stock: { ...empty.stock, clover: 2, moonberry: 1 } };
	expect(picnic(stocked, guests, now, "mixed")).toMatchObject({ next: "fair", action: "Serve now", ready: true });
	expect(picnic({ ...stocked, fair: { ...stocked.fair, today: true } }, guests, now, "mixed").action).toBe("Meal ready");
});

test("the sign never promises an early harvest and shows when a prepared meal can be served", () => {
	const night = new Date(2027, 1, 7, 23, 58).getTime();
	const opens = new Date(night + 120_000);
	const time = opens.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
	expect(farmClock(new Date(night + 61_000).toISOString(), night)).toBe(`tomorrow at ${time}`);
	const start = parseFarm(welcome)!;
	const ready = { ...start, fair: { today: true, best: 1, entries: 1 }, stock: { ...start.stock, clover: 3 } };
	const planned = { ...start.guestbook!, reopens_at: opens.toISOString() };
	expect(picnic(ready, planned, night).action).toBe(`Serve tomorrow at ${time}`);
	expect(picnic(ready, planned, opens.getTime()).action).toBe("Check the Fair");
});

test("the last harvest must beat the cutoff, and closing time never rounds up", () => {
	const end = new Date(2027, 1, 2, 14, 20, 17);
	const now = end.getTime() - 60 * 60_000;
	const time = end.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" });
	const farm = { ...parseFarm(welcome)!, season_ends_at: end.toISOString() };
	expect(closingTime(farm.season_ends_at, now)).toBe(`at ${time}`);
	expect(farmClock(new Date(end.getTime() - 1000).toISOString(), now, farm.season_ends_at)).toBe("just before closing");
	expect(ticklesToFinish(farm, end.getTime() - 1)).toBe(0);
	expect(ticklesToFinish(farm, end.getTime())).toBe(1);
	expect(ticklesToFinish(farm, end.getTime() + 599_999)).toBe(1);
	expect(ticklesToFinish(farm, end.getTime() + 600_000)).toBe(2);
	expect(ticklesToFinish(farm, end.getTime() + 7 * 3600_000 - 1)).toBe(42);
});

test("each picnic reveals one new note until the guest's story is complete", () => {
	const guests = parseFarm(welcome)!.guestbook!;
	expect(guestbookProgress(guests)).toMatchObject({ met: 0, count: 0, goal: "Fair Host", target: 3 });
	const all = new Set<string>();
	for (const guest of GUEST_IDS) {
		expect(guestNotes(guest, 0)).toEqual([]);
		const notes = guestNotes(guest, 5);
		expect(notes).toHaveLength(5);
		expect(guestNotes(guest, 2)).toEqual(notes.slice(0, 2));
		expect(guestNotes(guest, 6)).toEqual(notes);
		for (const note of notes) all.add(note);
	}
	expect(all.size).toBe(45);
	const visits = { ...guests.visits, pip: 6, dot: 1, luna: 1 };
	expect(guestbookProgress({ ...guests, visits })).toMatchObject({
		met: 3, count: 7, goal: "Friend of the Valley", target: 9,
	});
	const full = { ...visits, hazel: 5, moss: 5, fern: 5, bramble: 5, ash: 5, maple: 5, luna: 5, dot: 4 };
	expect(guestbookProgress({ ...guests, visits: full })).toMatchObject({
		met: 9, count: 44, goal: "Keeper of the Guestbook", target: 45,
	});
	expect(guestbookProgress({ ...guests, visits: { ...full, dot: 5 } })).toMatchObject({ count: 45, goal: null });
});
