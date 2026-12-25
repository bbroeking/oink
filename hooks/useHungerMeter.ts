// The Great Hungerer's season energy meter — client read of hunger_meter()
// (supabase/migrations/20260704200000_hunger_meter.sql, read-only derived SUM
// of all war contribution this season).
//
// GRACEFUL FALLBACK: until that migration is applied (it's held for review),
// the RPC doesn't exist and rpc() resolves null — the hook then reports the
// season's opening state (stage "gorged") with available:false so surfaces can
// render the looming, un-dented boss rather than an error or a blank.

import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect } from "expo-router/react-navigation";
import { rpc } from "@/utils/rpc";
import { SEASON_THEMES, type HungerStage } from "@/utils/seasonTheme";

export const HUNGER_STAGES: HungerStage[] = [
	"gorged",
	"stuffed",
	"full",
	"peckish",
	"hungry",
	"famished",
];

// Player-facing stage whisper (Patrick-Hand voice; the vignette shows the
// feeling, this line names it — never a number, per the taste standard).
// Season 1's words; the per-season copy lives in utils/seasonTheme.ts
// (`seasonTheme(id).stageCopy`), and this name stays for the surfaces that
// only ever speak the Hunger.
export const HUNGER_STAGE_LINE: Record<HungerStage, string> =
	SEASON_THEMES.snout_season_1.stageCopy;

export interface HungerMeter {
	stage: HungerStage;
	stageIndex: number; // 0 (gorged) … 5 (famished)
	total: number; // cumulative server-wide mud (kept for dev/debug; not rendered)
	nextThreshold: number | null;
	available: boolean; // false until the RPC exists / responds
}

// ── Hunger credit ─────────────────────────────────────────────────────
// One find = one tickle reclaimed, displayed raw (founder call 2026-07-07:
// the old ×1000 "big number" fiction made a single 4-find dig read as
// "4,000 reclaimed", which undercut the meter's credibility). The scale
// constant survives at 1 so every display keeps deriving from what the
// server reports — retuning stays a server-side act.
const HUNGER_CREDIT_SCALE = 1;

// Season 1's stage words (the Feast re-words them: `seasonTheme(id).levelNames`).
export const HUNGER_LEVEL_NAME: Record<HungerStage, string> =
	SEASON_THEMES.snout_season_1.levelNames;

// PROVISIONAL display ladder for the season guide — mirrors the server's
// current thresholds ([600, 1800, 3600, 6000, 9000], 20260714000000, in
// finds). Display-only, used where the live nextThreshold isn't available
// per-level; the server array is the truth and can be retuned live.
export const HUNGER_LEVEL_CREDIT_PREVIEW: number[] = [
	0, 600, 1800, 3600, 6000, 9000,
].map((t) => t * HUNGER_CREDIT_SCALE);

export function formatCredit(n: number): string {
	return n.toLocaleString("en-US");
}

const FALLBACK: HungerMeter = {
	stage: "gorged",
	stageIndex: 0,
	total: 0,
	nextThreshold: null,
	available: false,
};

// Pure mapper — exported for tests and for anywhere that gets a raw index.
export function stageForIndex(index: number): HungerStage {
	const i = Math.max(0, Math.min(HUNGER_STAGES.length - 1, Math.floor(index)));
	return HUNGER_STAGES[i];
}

// Within-stage progress (0..1) — how far the herd has drained him toward the
// NEXT stage. The ceiling is the live next_threshold; the floor comes from the
// display-preview ladder (the server owns real boundaries, so a retune can
// briefly skew the floor — clamping keeps the bar honest-looking either way).
// 1 when he's famished (no next threshold left), 0 while the meter is dark.
export function stageProgress(
	m: Pick<HungerMeter, "stageIndex" | "total" | "nextThreshold" | "available">
): number {
	if (!m.available) return 0;
	if (m.nextThreshold == null) return 1;
	const floor = (HUNGER_LEVEL_CREDIT_PREVIEW[m.stageIndex] ?? 0) / HUNGER_CREDIT_SCALE;
	const span = m.nextThreshold - floor;
	if (span <= 0) return 0;
	return Math.max(0, Math.min(1, (m.total - floor) / span));
}

// Pure threshold mapper (mirrors the server fold; used by tests + any local
// preview). Boundaries are the server's to own — this mirror is display-only.
export function stageIndexForTotal(total: number, thresholds: number[]): number {
	let idx = 0;
	for (let i = 0; i < thresholds.length; i++) {
		if (total >= thresholds[i]) idx = i + 1;
	}
	return Math.min(idx, HUNGER_STAGES.length - 1);
}

interface Wire {
	total?: number;
	stage?: string;
	stage_index?: number;
	next_threshold?: number | null;
}

// `refreshKey`: bump to force a refetch from the SAME screen — the dig happens
// in a modal that never blurs the season tab, so focus alone can't catch a
// meter that just moved (the stale-cards bug, 2026-07-07).
export function useHungerMeter(
	refreshKey?: number,
	enabled = true
): HungerMeter & { refresh: () => Promise<void> } {
	const [meter, setMeter] = useState<HungerMeter>(FALLBACK);
	const prevRefreshKeyRef = useRef(refreshKey);

	const refresh = useCallback(async () => {
		const data = await rpc<Wire>("hunger_meter");
		if (!data || typeof data.stage_index !== "number") {
			setMeter(FALLBACK);
			return;
		}
		setMeter({
			stage: stageForIndex(data.stage_index),
			stageIndex: Math.max(0, Math.min(5, data.stage_index)),
			total: data.total ?? 0,
			nextThreshold: data.next_threshold ?? null,
			available: true,
		});
	}, []);

	// Only re-fetch here when refreshKey actually changes after mount; initial
	// mount + screen refocus are handled once by useFocusEffect below.
	useEffect(() => {
		if (prevRefreshKeyRef.current === refreshKey) return;
		prevRefreshKeyRef.current = refreshKey;
		if (enabled) void refresh();
	}, [enabled, refresh, refreshKey]);

	// Fetch-on-mount alone left the meter stale for a whole session; refetch
	// whenever the hosting screen regains focus too.
	useFocusEffect(
		useCallback(() => {
			if (!enabled) return;
			void refresh();
		}, [enabled, refresh])
	);

	return { ...meter, refresh };
}
