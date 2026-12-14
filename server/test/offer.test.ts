// What the tables offer right now (multiplayer/games/index.ts): by post rests
// for all five games and Fence the Pen seats two (fun audit 2026-10-07). The
// one place the server meets the real registry, on purpose: these tests only
// knock on the doors (the welcome catalog, the queue, invites) and never play
// a move, so a rules change in a game cannot break them; only flipping the
// offer switch can, and then they say what changed.

import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { InviteSummary } from "../../multiplayer/protocol";
import { GAMES, GAME_IDS } from "../../multiplayer/games/index";
import { devToken, startServer, TestClient, type TestServer } from "./helpers";

let ts: TestServer | null = null;
afterEach(async () => {
	await ts?.close();
	ts = null;
});

const registry = () => startServer({ games: Object.values(GAMES) });

describe("the registry's offer, at every door", () => {
	it("lists every game live only, and Fence the Pen for two, in the welcome catalog", async () => {
		ts = await registry();
		const id = ts.pig(1, "Rosie");
		const client = await TestClient.connect(ts.url);
		const welcome = await client.auth(devToken(id));
		assert.deepEqual(welcome.catalog.map((c) => c.id).sort(), [...GAME_IDS].sort());
		for (const entry of welcome.catalog) assert.deepEqual(entry.paces, ["live"], `${entry.id} offers only live tables`);
		assert.deepEqual(welcome.catalog.find((c) => c.id === "fence_the_pen")?.seats, { min: 2, max: 2 });
		client.close();
	});

	it("refuses a by-post search for each game, and still seats a live one", async () => {
		ts = await registry();
		const a = await ts.connect(ts.pig(1));
		for (const game of GAME_IDS) {
			const res = await a.request({ t: "queue.join", games: [game], pace: "async" });
			assert.equal(!res.ok && res.error, "game_unavailable", `${game} by post`);
		}
		const all = await a.request({ t: "queue.join", games: GAME_IDS, pace: "async" });
		assert.equal(!all.ok && all.error, "game_unavailable", "every game at once, by post");
		const live = await a.request({ t: "queue.join", games: ["rootle"], pace: "live" });
		assert.equal(live.ok, true);
	});

	it("refuses a by-post invite for each game, and makes a Fence the Pen table for two", async () => {
		ts = await registry();
		const host = await ts.connect(ts.pig(1, "Rosie"));
		for (const game of GAME_IDS) {
			const res = await host.request({ t: "invite.create", game, kind: "link", pace: "async" });
			assert.equal(!res.ok && res.error, "game_unavailable", `${game} by post`);
		}
		const ack = await host.request({ t: "invite.create", game: "fence_the_pen", kind: "link", pace: "live" });
		assert.equal(ack.ok, true);
		const inv = (ack as { data: InviteSummary }).data;
		assert.equal(inv.seatsMax, 2);
		const lobby = await host.room((r) => r.roomId === inv.roomId);
		assert.equal(lobby.seatCount, 2);
	});
});
