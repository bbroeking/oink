// The registry's offer switches (multiplayer/games/index.ts): by post rests
// for all five games and Fence the Pen seats two, without touching a rule
// (fun audit 2026-10-07, "Before anyone plays"). The rules modules keep, and
// their suites keep testing, everything their rules support.

import { BY_POST_RESTING, GAMES, GAME_IDS, SEAT_CAPS, getGame, offered } from "../../multiplayer/games";
import { rootle } from "../../multiplayer/games/rootle/rules";
import { fence_the_pen } from "../../multiplayer/games/fence_the_pen/rules";
import { mud_volley } from "../../multiplayer/games/mud_volley/rules";
import { snout_says } from "../../multiplayer/games/snout_says/rules";
import { out_looking } from "../../multiplayer/games/out_looking/rules";
import { createRoom } from "../../multiplayer/engine";
import { testCards } from "../../multiplayer/testkit";
import type { AnyGame, GameId, Pace } from "../../multiplayer/types";

const RULES: Record<GameId, AnyGame> = { rootle, fence_the_pen, mud_volley, snout_says, out_looking };

function room(game: AnyGame, pace: Pace, seatCount: number) {
	return createRoom({ roomId: "00000000-registry", game, pace, source: "queue", seatCount, seats: testCards(seatCount), seed: "registry", now: 0 });
}

describe("what the tables offer right now", () => {
	it("rests by post for all five games", () => {
		expect([...BY_POST_RESTING].sort()).toEqual([...GAME_IDS].sort());
		for (const id of GAME_IDS) expect(GAMES[id].paces).toEqual(["live"]);
	});

	it("seats Fence the Pen two for now, and leaves every other game's seats as its rules have them", () => {
		expect(SEAT_CAPS).toEqual({ fence_the_pen: 2 });
		expect(GAMES.fence_the_pen.seats).toEqual({ min: 2, max: 2 });
		for (const id of GAME_IDS.filter((g) => g !== "fence_the_pen")) expect(GAMES[id].seats).toEqual(RULES[id].seats);
	});

	it("changes no rule: the modules keep their full range, and every rulesVersion is the module's own", () => {
		expect(fence_the_pen.seats).toEqual({ min: 2, max: 4 });
		for (const id of GAME_IDS) {
			expect(RULES[id].paces).toContain("async");
			const { paces, seats, ...served } = GAMES[id];
			const { paces: _p, seats: _s, ...rules } = RULES[id];
			expect(served).toEqual(rules);
			expect(GAMES[id].rulesVersion).toBe(RULES[id].rulesVersion);
			expect(getGame(id)).toBe(GAMES[id]);
		}
	});

	it("serves a game the switches leave alone exactly as its module wrote it", () => {
		const fresh = { ...rootle, id: "not_resting" as GameId };
		expect(offered(fresh)).toBe(fresh);
	});

	it("never caps under a game's own minimum", () => {
		const capped = offered({ ...fence_the_pen, seats: { min: 3, max: 4 } });
		expect(capped.seats).toEqual({ min: 3, max: 3 });
	});

	it("so the room engine refuses a by-post room for any of them, and a Fence table of three or four", () => {
		for (const id of GAME_IDS) {
			expect(() => room(GAMES[id], "async", GAMES[id].seats.min)).toThrow(RangeError);
			expect(() => room(GAMES[id], "live", GAMES[id].seats.min)).not.toThrow();
			// The rules themselves still run by post (a running table plays on).
			expect(() => room(RULES[id], "async", RULES[id].seats.min)).not.toThrow();
		}
		expect(() => room(GAMES.fence_the_pen, "live", 3)).toThrow(RangeError);
		expect(() => room(GAMES.fence_the_pen, "live", 4)).toThrow(RangeError);
		expect(() => room(fence_the_pen, "live", 4)).not.toThrow();
	});
});
