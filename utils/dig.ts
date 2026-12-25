// Truffle Patch dig / feeding-window server reads.
//
// Digging is crew-gated, purely co-op vs the Great Hungerer. This is the cheap
// poll RPC that backs the feeding strip's window state (countdown + who in your
// crew has already dug this feeding). The dig session itself (open/submit) lives
// in hooks/useRooting.ts; the pure board math in utils/rooting.ts.
//
// The global-race half of this module — standings reads, cycle math, and the
// pinned-row selectors — moved out to utils/race.ts in 2026-07 and retired with
// the herd race on 2026-09-21 (docs/design/2026-09-21-season-page-rewrite.md §4).

import { rpc } from "./rpc";
import { MILESTONE_THRESHOLDS } from "@/constants/dig";
import { applyFeedingStateTimeZone } from "@/utils/feedingTimeZone";
import {
  applyFeedingClock,
  feedingClockRequest,
  isCurrentFeedingClockRequest,
  type FeedingClockPayload,
} from "@/utils/feedingClock";
import {
  applyFeedingSchedule,
  sanitizeFeedingSchedule,
} from "@/utils/feedingConfig";

// A crewmate who has already dug this feeding (feeding_state / open_rooting).
export interface CrewDug {
  user_id: string;
  display_name: string;
  // Snout Deep (20260913060000): the layer the crewmate's dig ended on
  // (0 topsoil · 1 mud · 2 root) and whether he woke — null/absent on a
  // classic dig or an un-migrated server.
  layer_tied?: number | null;
  woke?: boolean;
}

export interface FeedingState extends FeedingClockPayload {
  window_index: number;
  window_ends_at: string;
  dug: boolean;
  crew_dug: CrewDug[];
  // The caller's own Snout Deep outcome this feeding (see CrewDug).
  layer_tied?: number | null;
  woke?: boolean;
  feeding_time_zone?: string;
  pending_feeding_time_zone?: string | null;
  pending_effective_at?: string | null;
  feeding_time_zone_changed_at?: string | null;
  feeding_schedule?: unknown;
}

// Coalesce concurrent in-flight feeding_state() reads (e.g. timezone
// registration + useFeedingClock firing together on boot / foreground resume).
const inFlightFeedingState = new Map<string, Promise<FeedingState | null>>();

export async function fetchFeedingState(
  userId?: string | null,
): Promise<FeedingState | null> {
  const key = userId ?? "__anon__";
  const existing = inFlightFeedingState.get(key);
  if (existing) return existing;

  const task = (async () => {
    const request = userId ? feedingClockRequest(userId) : null;
    const state = await rpc<FeedingState>("feeding_state");
    if (
      userId && request && !isCurrentFeedingClockRequest(userId, request)
    ) return null;
    if (state && userId && request) {
      const schedule = sanitizeFeedingSchedule(state.feeding_schedule);
      if (schedule) applyFeedingSchedule(schedule);
      // Install the effective zone before its phase snapshot, and exclude
      // AsyncStorage latency from the round-trip estimate.
      const persisted = applyFeedingStateTimeZone(userId, state);
      applyFeedingClock(userId, state, request);
      await persisted;
    }
    return state;
  })().finally(() => {
    if (inFlightFeedingState.get(key) === task) {
      inFlightFeedingState.delete(key);
    }
  });

  inFlightFeedingState.set(key, task);
  return task;
}

// ── Herd milestones (lifetime herd finds → re-themed dig titles) ──────────────
// Server-granted at 150 / 600 / 1800 lifetime herd finds; every current member
// earns the title + a snout purse. This is the display side: a pure mapper the
// herd-milestones row and the SounderCard summary both read so the copy can
// never drift between them. Titles mirror the migration's milestone table.
export const MILESTONE_TITLES: Record<number, string> = {
  150: "Root Rustler",
  600: "Truffle Baron",
  1800: "Hunger's Bane",
};

export interface MilestoneProgress {
  lifetimeFinds: number;
  /** Highest milestone the herd has crossed (title + threshold), or null. */
  earnedTitle: string | null;
  earnedThreshold: number | null;
  /** The next milestone still to reach; null once all are earned. */
  nextTitle: string | null;
  nextThreshold: number | null;
  /** Within-band progress toward the next milestone, 0..1 (1 when all done). */
  pct: number;
  allDone: boolean;
}

// Pure — exported for tests + every milestone surface. Thresholds come from
// MILESTONE_THRESHOLDS (client mirror of the server table); `lifetimeFinds` is
// the herd's cumulative credited finds (crew_state.lifetime_finds).
export function milestoneProgress(lifetimeFinds: number): MilestoneProgress {
  const finds = Math.max(0, Math.floor(lifetimeFinds || 0));
  let earnedThreshold: number | null = null;
  let nextThreshold: number | null = null;
  for (const t of MILESTONE_THRESHOLDS) {
    if (finds >= t) earnedThreshold = t;
    else {
      nextThreshold = t;
      break;
    }
  }
  const allDone = nextThreshold == null;
  const floor = earnedThreshold ?? 0;
  const span = nextThreshold == null ? 0 : nextThreshold - floor;
  const pct = allDone
    ? 1
    : span <= 0
      ? 0
      : Math.max(0, Math.min(1, (finds - floor) / span));
  return {
    lifetimeFinds: finds,
    earnedTitle:
      earnedThreshold != null ? MILESTONE_TITLES[earnedThreshold] : null,
    earnedThreshold,
    nextTitle: nextThreshold != null ? MILESTONE_TITLES[nextThreshold] : null,
    nextThreshold,
    pct,
    allDone,
  };
}
