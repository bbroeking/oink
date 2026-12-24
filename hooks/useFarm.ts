import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { rpcAction } from "@/utils/rpc";
import { parseFarm, type Farm, type FarmIntent } from "@/utils/farm/model";
import { farmReceipt, farmRefusal, type FarmFeedback } from "@/utils/farm/receipt";

type Reply = { farm?: unknown; receipt?: unknown };
type Snapshot = {
	farm: Farm | null;
	inactive: boolean;
	receivedAt: number;
	offline: boolean;
	busy: boolean;
	growthPulse: number;
};
const EMPTY: Snapshot = { farm: null, inactive: false, receivedAt: 0, offline: false, busy: false, growthPulse: 0 };

// The store lives for one mounted Home and one identity. Old handlers cannot
// write under a new login, even when a modal survives a navigation change.
function createSession(userId: string | null) {
	let snapshot = EMPTY;
	const listeners = new Set<() => void>();
	let sequence = 0;
	let applied = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const live = () => !!userId && listeners.size > 0;
	function subscribe(listener: () => void) {
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
			if (!listeners.size) {
				clearTimeout(timer);
				timer = undefined;
			}
		};
	}
	function publish(change: Partial<Snapshot>) {
		snapshot = { ...snapshot, ...change };
		listeners.forEach((listener) => listener());
	}
	function reconcile(request: number, farm: Farm | null, reason?: string) {
		if (!live()) return;
		if (request < applied && (!farm || !snapshot.farm || farm.revision <= snapshot.farm.revision)) return;
		applied = Math.max(applied, request);
		if (farm) {
			if (snapshot.farm && farm.revision < snapshot.farm.revision) return;
			publish({ farm, receivedAt: Date.now(), offline: false, inactive: false });
		} else if (reason === "network") {
			publish({ offline: true });
		} else {
			publish({ ...EMPTY, inactive: reason === "inactive" });
		}
	}
	async function refresh() {
		if (!live()) return;
		const request = ++sequence;
		const reply = await rpcAction<Reply>("farm_state");
		reconcile(request, reply.ok ? parseFarm(reply.farm) : null, reply.ok ? undefined : reply.reason);
	}
	async function act(intent: FarmIntent): Promise<FarmFeedback | null> {
		if (!live() || !snapshot.farm || snapshot.busy) return null;
		const request = ++sequence;
		const { action, ...args } = intent;
		const revision = snapshot.farm.revision;
		publish({ busy: true });
		try {
			const reply = await rpcAction<Reply>("farm_action", {
				p_action: action, p_revision: revision, p_args: args,
			});
			if (!live()) return null;
			const farm = parseFarm(reply.farm);
			if (!farm && (reply.ok || reply.reason === "network" || reply.reason === "no_data")) {
				// The server may have committed. Never replay an uncertain spend.
				await refresh();
				return farmRefusal("network");
			}
			reconcile(request, farm, reply.ok ? undefined : reply.reason);
			return reply.ok ? farmReceipt(intent, reply.receipt) : farmRefusal(reply.reason);
		} finally {
			if (live()) publish({ busy: false });
		}
	}
	function onTickle(revision?: number) {
		if (!live() || !snapshot.farm || !revision || revision <= snapshot.farm.revision) return;
		publish({ growthPulse: Math.max(revision, snapshot.growthPulse) });
		if (timer) return;
		timer = setTimeout(() => {
			timer = undefined;
			void refresh();
		}, 220);
	}
	return { subscribe, getSnapshot: () => snapshot, refresh, act, onTickle };
}

export function useFarm(userId: string | null, focused: boolean, refreshBank?: () => void) {
	const session = useMemo(() => createSession(userId), [userId]);
	const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
	// A cutover in either direction can arrive while Home stays open.
	// Compare only confirmed states for this account. The bank lives in home_stats.
	const previous = useRef<{ session: typeof session; active: boolean } | null>(null);
	const active = !!state.farm;
	useEffect(() => {
		if (!active && !state.inactive) return;
		const changed = previous.current?.session === session && previous.current.active !== active;
		previous.current = { session, active };
		if (changed) refreshBank?.();
	}, [active, state.inactive, session, refreshBank]);

	useEffect(() => {
		if (!userId || !focused) return;
		void session.refresh();
		const subscription = AppState.addEventListener("change", (next) => {
			if (next === "active") void session.refresh();
		});
		return () => subscription.remove();
	}, [userId, focused, session]);

	// An installed but inactive season needs only an occasional launch check.
	// Never poll an unknown RPC, a hidden tab or a background app.
	const interval = active ? 60_000 : state.inactive ? 300_000 : 0;
	const boundary = state.farm?.guestbook?.reopens_at ?? state.farm?.season_ends_at;
	const checkFairAt = boundary && state.farm
		? state.receivedAt + Date.parse(boundary) - Date.parse(state.farm.server_now) : 0;
	useEffect(() => {
		if (!focused || !interval) return;
		// Confirm the next Fair opening or season close with the server.
		// A failed read goes back to the normal cadence.
		let timer: ReturnType<typeof setTimeout>;
		function schedule() {
			const untilFair = checkFairAt - Date.now();
			timer = setTimeout(() => {
				if (AppState.currentState === "active") void session.refresh();
				schedule();
			}, untilFair > 0 ? Math.min(untilFair, interval) : interval);
		}
		schedule();
		return () => clearTimeout(timer);
	}, [session, focused, interval, checkFairAt]);
	return { ...state, refresh: session.refresh, act: session.act, onTickle: session.onTickle };
}
export type FarmController = ReturnType<typeof useFarm>;
