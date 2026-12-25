// Lounge realtime peers (P2a — docs/lounge-farm-spec.md).
//
// One Supabase Realtime channel per shard. Presence announces who's here
// (username); broadcast `pos` events stream movement at ~10 Hz while a pig
// is walking. Client-authoritative — the lounge is a hangout, there is
// nothing to cheat for. Channel authorization on is_vip hardens at
// P2-final; this scaffold rides the client route gate.
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/utils/supabase";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { isPigId, type PigId } from "@/utils/pigs";

// An active emote bubble: the emote's index + Date.now() when it went up.
export interface LoungeEmote {
	i: number;
	at: number;
}

// A station seat claim (P2b): which station, which seat, and since =
// Date.now() of sitting (earliest wins conflicts).
export interface LoungeStation {
	id: string;
	slot: number;
	since: number;
}

export interface LoungePeer {
	key: string; // user id
	username: string;
	pigId: PigId;
	x: number;
	y: number;
	dir: number; // 0=S 1=N 2=E 3=W
	movedAt: number; // Date.now() of last pos event — drives walk anim
	emote?: LoungeEmote; // active emote bubble
	// Station seat claim, carried in presence so it self-heals on disconnect.
	station?: LoungeStation | null;
}

// Wire shapes of the two broadcast events (see `send` below). Both are vetted
// on receipt — a peer on a different build could send anything.
interface PosPayload {
	key: string;
	x: number;
	y: number;
	dir: number;
	pigId?: string;
}
interface EmotePayload {
	key: string;
	i: number;
}
const isRecord = (v: unknown): v is Record<string, unknown> =>
	typeof v === "object" && v !== null;
function isPosPayload(v: unknown): v is PosPayload {
	return (
		isRecord(v) &&
		typeof v.key === "string" &&
		v.key.length > 0 &&
		typeof v.x === "number" &&
		typeof v.y === "number" &&
		typeof v.dir === "number" &&
		(v.pigId === undefined || typeof v.pigId === "string")
	);
}
function isEmotePayload(v: unknown): v is EmotePayload {
	return isRecord(v) && typeof v.key === "string" && v.key.length > 0 && typeof v.i === "number";
}

export interface LoungeRoom {
	peers: LoungePeer[];
	// Publish my position (throttle at the call site).
	sendPos: (x: number, y: number, dir: number) => void;
	sendEmote: (i: number) => void;
	// Re-track presence with a station claim (or null to stand up).
	setStation: (st: LoungeStation | null) => void;
}

const SHARD = "lounge:1"; // shard picker lands with P2-final

export function useLoungePeers(
	uid: string | null,
	username: string,
	spawn: { x: number; y: number },
	pigId: PigId = "rosie"
): LoungeRoom {
	const [peers, setPeers] = useState<LoungePeer[]>([]);
	const chanRef = useRef<RealtimeChannel | null>(null);
	const peersRef = useRef<Map<string, LoungePeer>>(new Map());

	useEffect(() => {
		if (!uid) return;
		const chan = supabase.channel(SHARD, {
			config: {
				presence: { key: uid },
				broadcast: { self: false },
			},
		});
		chanRef.current = chan;

		let flushTimer: ReturnType<typeof setTimeout> | null = null;
		let dirty = false;
		const flushNow = () => {
			if (flushTimer) {
				clearTimeout(flushTimer);
				flushTimer = null;
			}
			dirty = false;
			setPeers(Array.from(peersRef.current.values()));
		};
		// Coalesce high-frequency peer movement packets (up to 10Hz × N peers)
		// to at most 20Hz React state updates instead of hundreds per second.
		const schedulePosFlush = () => {
			dirty = true;
			if (flushTimer) return;
			flushTimer = setTimeout(() => {
				flushTimer = null;
				if (!dirty) return;
				dirty = false;
				setPeers(Array.from(peersRef.current.values()));
			}, 50);
		};

		chan.on("presence", { event: "sync" }, () => {
			const state = chan.presenceState<{
				username: string;
				pigId?: string;
				station?: LoungeStation | null;
			}>();
			const seen = new Set<string>();
			for (const key of Object.keys(state)) {
				if (key === uid) continue;
				seen.add(key);
				const existing = peersRef.current.get(key);
				if (existing) {
					if (state[key][0]?.username) existing.username = state[key][0].username;
					existing.station = state[key][0]?.station ?? null;
					existing.pigId = isPigId(state[key][0]?.pigId) ? state[key][0].pigId : "rosie";
				}
				if (!existing) {
					peersRef.current.set(key, {
						key,
						username: state[key][0]?.username ?? "a pig",
						pigId: isPigId(state[key][0]?.pigId) ? state[key][0].pigId : "rosie",
						// Spawn where we spawn until their first pos event lands.
						x: spawn.x,
						y: spawn.y,
						dir: 0,
						movedAt: 0,
						station: state[key][0]?.station ?? null,
					});
				}
			}
			for (const key of peersRef.current.keys()) {
				if (!seen.has(key)) peersRef.current.delete(key);
			}
			flushNow();
		});

		chan.on("broadcast", { event: "pos" }, ({ payload }) => {
			// Broadcast payloads are untyped jsonb; vet the shape before trusting it.
			const p = isPosPayload(payload) ? payload : null;
			if (!p || p.key === uid) return;
			const peer = peersRef.current.get(p.key);
			if (peer) {
				peer.x = p.x;
				peer.y = p.y;
				peer.dir = p.dir;
				if (isPigId(p.pigId)) peer.pigId = p.pigId;
				peer.movedAt = Date.now();
			} else {
				peersRef.current.set(p.key, {
					key: p.key,
					username: "a pig",
					pigId: isPigId(p.pigId) ? p.pigId : "rosie",
					x: p.x,
					y: p.y,
					dir: p.dir,
					movedAt: Date.now(),
				});
			}
			schedulePosFlush();
		});

		chan.on("broadcast", { event: "emote" }, ({ payload }) => {
			const p = isEmotePayload(payload) ? payload : null;
			if (!p || p.key === uid) return;
			const peer = peersRef.current.get(p.key);
			if (peer) {
				peer.emote = { i: p.i, at: Date.now() };
				flushNow();
			}
		});

		chan.subscribe(async (status) => {
			if (status === "SUBSCRIBED") {
				await chan.track({ username, pigId });
			}
		});

		return () => {
			if (flushTimer) clearTimeout(flushTimer);
			chanRef.current = null;
			peersRef.current.clear();
			supabase.removeChannel(chan);
		};
	}, [uid, username, spawn.x, spawn.y, pigId]);

	const sendPos = useCallback(
		(x: number, y: number, dir: number) => {
			chanRef.current
				?.send({
					type: "broadcast",
					event: "pos",
					payload: { key: uid, x: Math.round(x), y: Math.round(y), dir, pigId },
				})
				.catch(() => {});
		},
		[uid, pigId]
	);

	const setStation = useCallback(
		(st: LoungeStation | null) => {
			const chan = chanRef.current;
			if (!chan) return;
			chan.track({ username, pigId, station: st }).catch(() => {});
		},
		[username, pigId]
	);

	const sendEmote = useCallback(
		(i: number) => {
			chanRef.current
				?.send({ type: "broadcast", event: "emote", payload: { key: uid, i } })
				.catch(() => {});
		},
		[uid]
	);

	return { peers, sendPos, sendEmote, setStation };
}
