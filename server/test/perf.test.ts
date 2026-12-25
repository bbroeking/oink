// Cost & performance regression tests for the play server: verifies exact store
// query counts and edge cases for room persistence debouncing, post-overlap
// summariesFor skipping, invite preview caching/headers, link-invite DB trips,
// batched boot rehydration, and idle settings poll backoff.

import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { RoomState } from "../../multiplayer/engine";
import { PROTOCOL_VERSION } from "../../multiplayer/protocol";
import { ManualClock } from "../src/clock";
import { CLOSE } from "../src/hub";
import { MemoryStore } from "../src/store/memory";
import type { InviteRecord, PlayerRecord } from "../src/store/types";
import { devToken, startServer, TestClient, uid, type TestServer } from "./helpers";

class CountingStore extends MemoryStore {
	readonly calls: Record<string, number> = {};
	failListOpenMatches = false;
	duplicateInsertAttempts = 0;

	private count(name: string): void {
		this.calls[name] = (this.calls[name] ?? 0) + 1;
	}

	resetCounts(): void {
		for (const k of Object.keys(this.calls)) delete this.calls[k];
	}

	override async loadPlayer(userId: string): Promise<PlayerRecord | null> {
		this.count("loadPlayer");
		return super.loadPlayer(userId);
	}

	override async loadPlayers(userIds: string[]): Promise<Map<string, PlayerRecord>> {
		this.count("loadPlayers");
		return super.loadPlayers(userIds);
	}

	override async loadSocialGraph(userId: string) {
		this.count("loadSocialGraph");
		return super.loadSocialGraph(userId);
	}

	override async getSettings() {
		this.count("getSettings");
		return super.getSettings();
	}

	override async insertInvite(invite: InviteRecord): Promise<boolean> {
		this.count("insertInvite");
		if (this.duplicateInsertAttempts > 0) {
			this.duplicateInsertAttempts--;
			return false;
		}
		return super.insertInvite(invite);
	}

	override async loadInvite(code: string): Promise<InviteRecord | null> {
		this.count("loadInvite");
		return super.loadInvite(code);
	}

	override async saveMatch(state: RoomState): Promise<void> {
		this.count("saveMatch");
		return super.saveMatch(state);
	}

	override async loadMatch(roomId: string): Promise<RoomState | null> {
		this.count("loadMatch");
		return super.loadMatch(roomId);
	}

	override async listOpenMatches(): Promise<RoomState[]> {
		this.count("listOpenMatches");
		if (this.failListOpenMatches) throw new Error("transient boot error");
		return super.listOpenMatches();
	}

	override async listMatchesForUser(userId: string): Promise<RoomState[]> {
		this.count("listMatchesForUser");
		return super.listMatchesForUser(userId);
	}
}

let ts: TestServer | null = null;
afterEach(async () => {
	await ts?.close();
	ts = null;
});

describe("play server cost & perf optimizations", () => {
	it("srv-03: coalesces live moves under 5s debounce and skips ended presence-only writes", async () => {
		const store = new CountingStore();
		ts = await startServer({ store });
		const [p1, p2] = [ts.pig(1, "Rosie"), ts.pig(2, "Bramble")];
		const a = await ts.connect(p1);
		const b = await ts.connect(p2);
		await a.request({ t: "queue.join", games: ["fence_the_pen"], pace: "live" });
		await b.request({ t: "queue.join", games: ["fence_the_pen"], pace: "live" });
		const starting = await a.room((r) => r.phase === "starting");
		await ts.advance(ts.server.config.timing.countdownMs);
		let snap = await a.room((r) => r.roomId === starting.roomId && r.phase === "playing");
		await ts.settle();

		store.resetCounts();
		const bySeat = (seat: number) => (snap.seats[seat].userId === p1 ? a : b);
		// 4 rapid live moves inside a 2-second burst (1 every 500ms) -> 0 debounced writes yet
		for (let i = 0; i < 4; i++) {
			const mover = bySeat(snap.activeSeats[0]);
			const cur = mover.latest(starting.roomId)!;
			const ack = await mover.request({ t: "room.action", roomId: starting.roomId, rev: cur.rev, action: { type: "take", n: 1 } });
			assert.equal(ack.ok, true);
			await ts.advance(500);
			snap = a.latest(starting.roomId)!;
			if (snap.phase === "ended") break;
		}
		assert.equal(store.calls.saveMatch ?? 0, 0, "rapid live moves stay debounced under 5s window");

		// Finish the match: phase transition playing -> ended persists immediately
		while (snap.phase !== "ended") {
			const mover = bySeat(snap.activeSeats[0]);
			const cur = mover.latest(starting.roomId)!;
			await mover.request({ t: "room.action", roomId: starting.roomId, rev: cur.rev, action: { type: "take", n: 1 } });
			await ts.settle();
			snap = a.latest(starting.roomId)!;
		}
		assert.equal(store.calls.saveMatch, 1, "playing -> ended persists once immediately");

		// Post-game disconnect (pure connected flip on ended room) triggers 0 DB writes
		store.resetCounts();
		a.close();
		await ts.waitOffline(p1);
		await ts.advance(10_000);
		assert.equal(store.calls.saveMatch ?? 0, 0, "presence-only flip on ended room does not write DB");
	});

	it("srv-01: queries listMatchesForUser during deploy overlap or boot failure, skips after overlap", async () => {
		const store = new CountingStore();
		const clock = new ManualClock();
		ts = await startServer({ store, clock });
		const p1 = ts.pig(1, "Rosie");

		// Inside the 180s deploy-overlap window: still queries store (even with deferred === 0)
		store.resetCounts();
		const c1 = await ts.connect(p1);
		assert.equal(store.calls.listMatchesForUser, 1, "queries store during deploy overlap window");

		// Past the 180s overlap window: skips store completely on sync and reconnect
		await ts.advance(181_000);
		store.resetCounts();
		await c1.request({ t: "sync" });
		assert.equal(store.calls.listMatchesForUser ?? 0, 0, "skips listMatchesForUser on sync after overlap");
		const c2 = await ts.connect(p1);
		assert.equal(store.calls.listMatchesForUser ?? 0, 0, "skips listMatchesForUser on auth after overlap");
		c2.close();
		await ts.close();

		// When listOpenMatches fails at boot, never skips listMatchesForUser even past 180s
		store.failListOpenMatches = true;
		ts = await startServer({ store, clock });
		await ts.advance(200_000);
		store.resetCounts();
		const c3 = await ts.connect(p1);
		assert.equal(store.calls.listMatchesForUser, 1, "never skips store when boot rehydrate failed");
		c3.close();
	});

	it("srv-05: publicPreview never loads dead rooms, caches cold/404 lookups, and sets safe Cache-Control", async () => {
		const store = new CountingStore();
		const clock = new ManualClock();
		ts = await startServer({ store, clock });
		const hostId = ts.pig(1, "Rosie");
		const host = await ts.connect(hostId);
		const ack = await host.request({ t: "invite.create", game: "fence_the_pen", kind: "link", pace: "live" });
		assert.equal(ack.ok, true);
		const inv = (ack as { data: { code: string; roomId: string } }).data;

		// Live open invite -> short 5s public Cache-Control
		const openRes = await fetch(`${ts.server.httpUrl}/v1/invites/${inv.code}`);
		assert.equal(openRes.status, 200);
		assert.equal(openRes.headers.get("cache-control"), "public, max-age=5");

		// Cancel -> strictly terminal status gets 300s public Cache-Control
		await host.request({ t: "invite.cancel", code: inv.code });
		const cancelledRes = await fetch(`${ts.server.httpUrl}/v1/invites/${inv.code}`);
		assert.equal(cancelledRes.status, 200);
		assert.equal(cancelledRes.headers.get("cache-control"), "public, max-age=300");

		// Restart with the cancelled invite only in DB (cold lookup): must NEVER call loadMatch, and caches preview
		await ts.close();
		ts = await startServer({ store, clock });
		store.resetCounts();
		const cold1 = await fetch(`${ts.server.httpUrl}/v1/invites/${inv.code}`);
		assert.equal(cold1.status, 200);
		assert.equal(cold1.headers.get("cache-control"), "public, max-age=300");
		assert.equal(store.calls.loadMatch ?? 0, 0, "publicPreview never loads room JSONB");
		assert.equal(store.calls.loadInvite, 1);

		const cold2 = await fetch(`${ts.server.httpUrl}/v1/invites/${inv.code}`);
		assert.equal(cold2.status, 200);
		assert.equal(store.calls.loadInvite, 1, "repeat cold preview served from bounded cache");

		// Negative cache for unknown codes
		store.resetCounts();
		assert.equal((await fetch(`${ts.server.httpUrl}/v1/invites/ZZZZ9999`)).status, 404);
		assert.equal((await fetch(`${ts.server.httpUrl}/v1/invites/ZZZZ9999`)).status, 404);
		assert.equal(store.calls.loadInvite, 1, "unknown code negative-cached for 60s");
	});

	it("srv-06: link invite skips social+precheck, insertInvite retries on 23505, rehydrate batches cards", async () => {
		const store = new CountingStore();
		const clock = new ManualClock();
		ts = await startServer({ store, clock });
		const [p1, p2] = [ts.pig(1, "Rosie"), ts.pig(2, "Bramble")];
		const host = await ts.connect(p1);

		store.resetCounts();
		store.duplicateInsertAttempts = 1; // force one PK collision retry
		const ack = await host.request({ t: "invite.create", game: "fence_the_pen", kind: "link", pace: "live" });
		assert.equal(ack.ok, true);
		assert.equal(store.calls.loadSocialGraph ?? 0, 0, "link invite skips refreshSocial");
		assert.equal(store.calls.loadInvite ?? 0, 0, "create skips pre-check SELECT *");
		assert.equal(store.calls.insertInvite, 2, "retried cleanly on duplicate code");

		// Seed two open invites whose rooms aren't loaded so rehydrate must batch cards
		const now = clock.now();
		await store.saveInvite({
			code: "AAAA2222",
			game: "fence_the_pen",
			pace: "live",
			kind: "link",
			fromUser: p1,
			toUsers: [],
			crewId: null,
			roomId: null,
			status: "open",
			seatsMax: 2,
			acceptedBy: [],
			declinedBy: [],
			createdAt: now,
			updatedAt: now,
			expiresAt: now + 60_000,
		});
		await store.saveInvite({
			code: "BBBB3333",
			game: "fence_the_pen",
			pace: "live",
			kind: "link",
			fromUser: p2,
			toUsers: [],
			crewId: null,
			roomId: null,
			status: "open",
			seatsMax: 2,
			acceptedBy: [],
			declinedBy: [],
			createdAt: now,
			updatedAt: now,
			expiresAt: now + 60_000,
		});
		await ts.close();

		store.resetCounts();
		ts = await startServer({ store, clock });
		assert.equal(store.calls.loadPlayer ?? 0, 0, "rehydrate makes 0 N+1 loadPlayer calls");
		assert.equal(store.calls.loadPlayers, 1, "rehydrate batches uncached inviter cards in 1 query");
		// Linked room invite's summary.from must only carry PlayerCard keys (no EngineSeat leakage)
		const code = (ack as { data: { code: string } }).data.code;
		const c = await ts.connect(p1);
		const summary = ts.server.invites.openFor(p1).find((i) => i.code === code);
		assert.ok(summary);
		assert.deepEqual(Object.keys(summary.from).sort(), ["look", "name", "userId"]);
		c.close();
	});

	it("srv-04: backs off settings polling when idle and refreshes on-demand before auth gate", async () => {
		const store = new CountingStore();
		const clock = new ManualClock();
		store.setSettings({ multiplayerEnabled: false });
		ts = await startServer({ store, clock, config: { access: "flag", settingsPollMs: 60_000 } });
		const p1 = ts.pig(1, "Rosie");

		// Idle for 14 minutes with 0 connections & 0 rooms -> 0 background polls (backed off to 15m)
		store.resetCounts();
		await ts.advance(14 * 60_000);
		assert.equal(store.calls.getSettings ?? 0, 0, "0 settings polls during 14m idle backoff");

		// Operator flips multiplayer ON while server is idle; first auth awaits fresh settings and succeeds
		store.setSettings({ multiplayerEnabled: true });
		const client = await TestClient.connect(ts.url);
		client.send({ t: "auth", token: devToken(p1), protocol: PROTOCOL_VERSION });
		const welcome = await client.nextOf("welcome");
		assert.equal(welcome.userId, p1, "first auth after idle flip sees fresh multiplayerEnabled=true");
		assert.equal(store.calls.getSettings, 1, "ensureFresh fetched once before auth gate");

		// Now that a pig is connected, polling returns to the active 60s cadence
		store.resetCounts();
		await ts.advance(60_000);
		assert.equal(store.calls.getSettings, 1, "active connection polls on 60s cadence");
		client.close();
		await ts.waitOffline(p1);

		// Confirm still refused when flag flips back OFF after idle
		await ts.advance(2 * 60_000);
		store.setSettings({ multiplayerEnabled: false });
		const refused = await TestClient.connect(ts.url);
		refused.send({ t: "auth", token: devToken(p1), protocol: PROTOCOL_VERSION });
		assert.equal((await refused.closed).code, CLOSE.notAllowed);
	});
});
