import {
  feedingClockRequest,
  feedingNowMs,
  isCurrentFeedingClockRequest,
  invalidateFeedingClockSnapshot,
  resetFeedingClockSession,
} from "@/utils/feedingClock";
import { DIG_TIME_ZONE } from "@/constants/dig";

const CACHE_PREFIX = "feeding_time_zone_v1:";

type CivilTime = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second?: number;
};

type TimeZoneState = {
  ok?: boolean;
  feeding_time_zone?: unknown;
  pending_feeding_time_zone?: unknown;
  pending_effective_at?: unknown;
  feeding_time_zone_changed_at?: unknown;
};

let effectiveZone = DIG_TIME_ZONE;
let activeUserId: string | null = null;
let pendingRefreshAtMs: number | null = null;
let lastRegisteredZone: string | null = null;
let zoneRevision = 0;
const listeners = new Set<() => void>();

const MAX_ZONE_VALIDITY_CACHE = 256;
const MAX_FORMATTER_CACHE = 64;
const zoneValidityCache = new Map<string, boolean>();
const civilFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getCivilFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = civilFormatterCache.get(timeZone);
  if (formatter) return formatter;
  formatter = new Intl.DateTimeFormat("en-US-u-ca-gregory-nu-latn", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  if (civilFormatterCache.size >= MAX_FORMATTER_CACHE) {
    civilFormatterCache.clear();
  }
  civilFormatterCache.set(timeZone, formatter);
  return formatter;
}

function isIanaTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  const cached = zoneValidityCache.get(value);
  if (cached !== undefined) return cached;
  let valid = false;
  try {
    getCivilFormatter(value);
    valid = true;
  } catch {
    valid = false;
  }
  if (zoneValidityCache.size >= MAX_ZONE_VALIDITY_CACHE) {
    zoneValidityCache.clear();
  }
  zoneValidityCache.set(value, valid);
  return valid;
}

export function feedingTimeZone(): string {
  return effectiveZone;
}

export function applyEffectiveFeedingTimeZone(zone: unknown): boolean {
  if (!isIanaTimeZone(zone) || zone === effectiveZone) return false;
  effectiveZone = zone;
  invalidateFeedingClockSnapshot();
  listeners.forEach((listener) => listener());
  return true;
}

export function subscribeFeedingTimeZone(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function pendingFeedingTimeZoneRefreshAt(): number | null {
  return pendingRefreshAtMs;
}

export function resetFeedingTimeZoneSession(
  userId: string | null = null,
): void {
  activeUserId = userId;
  zoneRevision += 1;
  resetFeedingClockSession(userId);
  pendingRefreshAtMs = null;
  lastRegisteredZone = null;
  if (effectiveZone !== DIG_TIME_ZONE) {
    effectiveZone = DIG_TIME_ZONE;
    listeners.forEach((listener) => listener());
  }
}

function civilParts(epochMs: number, timeZone: string): CivilTime {
  const parts = getCivilFormatter(timeZone).formatToParts(epochMs);
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    switch (part.type) {
      case "year":
        year = Number(part.value);
        break;
      case "month":
        month = Number(part.value);
        break;
      case "day":
        day = Number(part.value);
        break;
      case "hour":
        hour = Number(part.value);
        break;
      case "minute":
        minute = Number(part.value);
        break;
      case "second":
        second = Number(part.value);
        break;
    }
  }
  return { year, month, day, hour, minute, second };
}

export function zonedCivilParts(epochMs: number, timeZone: string): CivilTime {
  return civilParts(
    epochMs,
    isIanaTimeZone(timeZone) ? timeZone : DIG_TIME_ZONE,
  );
}

function civilStamp(civil: CivilTime): number {
  return Date.UTC(
    civil.year,
    civil.month - 1,
    civil.day,
    civil.hour,
    civil.minute,
    civil.second ?? 0,
  );
}

function zoneOffsetAt(epochMs: number, timeZone: string): number {
  return civilStamp(civilParts(epochMs, timeZone)) - epochMs;
}

/** Convert an IANA-zone wall clock to an instant. Folds choose the later,
 * standard-time instant to match PostgreSQL `timestamp AT TIME ZONE`; gaps
 * move forward by the size of the gap. */
export function zonedCivilToEpochMs(
  civil: CivilTime,
  timeZone: string,
): number {
  const zone = isIanaTimeZone(timeZone) ? timeZone : DIG_TIME_ZONE;
  const wanted = civilStamp(civil);

  // Fast path: probe around the estimated instant (±24h straddles any DST
  // transition, including 30-min offsets and ±14h zones). Outside a DST
  // window, offsetBefore === offsetAfter and the first candidate is unique.
  const offset0 = zoneOffsetAt(wanted, zone);
  const guess = wanted - offset0;
  const offsetBefore = zoneOffsetAt(guess - 24 * 3600000, zone);
  const offsetAfter = zoneOffsetAt(guess + 24 * 3600000, zone);

  if (offsetBefore === offsetAfter && offsetBefore === offset0) {
    if (civilStamp(civilParts(guess, zone)) === wanted) return guess;
  }

  // Transition window (DST fold or gap): evaluate the distinct candidate
  // offsets observed around the wall time; folds select the later instant.
  let best = -Infinity;
  const cand0 = wanted - offset0;
  if (civilStamp(civilParts(cand0, zone)) === wanted && cand0 > best) {
    best = cand0;
  }
  if (offsetBefore !== offset0) {
    const candB = wanted - offsetBefore;
    if (civilStamp(civilParts(candB, zone)) === wanted && candB > best) {
      best = candB;
    }
  }
  if (offsetAfter !== offset0 && offsetAfter !== offsetBefore) {
    const candA = wanted - offsetAfter;
    if (civilStamp(civilParts(candA, zone)) === wanted && candA > best) {
      best = candA;
    }
  }
  if (best !== -Infinity) return best;

  // Missing local time (spring-forward gap): the offset before the transition
  // preserves elapsed wall time across the gap (02:30 -> 03:30 for +1h jump).
  const before = wanted - 36 * 3600000;
  return wanted - zoneOffsetAt(before, zone);
}

function applyServerState(userId: string, state: TimeZoneState): boolean {
  if (activeUserId !== userId) return false;
  zoneRevision += 1;
  const pendingAt =
    typeof state.pending_effective_at === "string"
      ? new Date(state.pending_effective_at).getTime()
      : NaN;
  pendingRefreshAtMs =
    isIanaTimeZone(state.pending_feeding_time_zone) &&
    Number.isFinite(pendingAt)
      ? pendingAt
      : null;
  return applyEffectiveFeedingTimeZone(state.feeding_time_zone);
}

export async function applyFeedingStateTimeZone(
  userId: string,
  state: TimeZoneState,
): Promise<boolean> {
  if (!isIanaTimeZone(state.feeding_time_zone) || activeUserId !== userId) {
    return false;
  }
  const changed = applyServerState(userId, state);
  try {
    const { default: AsyncStorage } =
      require("@react-native-async-storage/async-storage") as typeof import("@react-native-async-storage/async-storage");
    await AsyncStorage.setItem(
      `${CACHE_PREFIX}${userId}`,
      state.feeding_time_zone,
    );
  } catch {
    // The server zone is already applied; the cache only seeds the next cold start.
  }
  return changed;
}

export async function hydrateFeedingTimeZone(userId: string): Promise<boolean> {
  activeUserId = userId;
  effectiveZone = DIG_TIME_ZONE;
  const revision = zoneRevision;
  try {
    const { default: AsyncStorage } =
      require("@react-native-async-storage/async-storage") as typeof import("@react-native-async-storage/async-storage");
    const cached = await AsyncStorage.getItem(`${CACHE_PREFIX}${userId}`);
    if (activeUserId !== userId || revision !== zoneRevision) return false;
    return applyEffectiveFeedingTimeZone(cached);
  } catch {
    return false;
  }
}

export async function registerDeviceFeedingTimeZone(
  userId: string,
): Promise<boolean> {
  if (activeUserId !== userId) return false;
  const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!isIanaTimeZone(deviceZone)) return false;
  // Skip steady-state foreground re-registration when this session has already
  // registered the same device zone and no pending zone transition has elapsed.
  if (
    lastRegisteredZone === deviceZone &&
    (pendingRefreshAtMs === null || pendingRefreshAtMs > feedingNowMs())
  ) {
    return false;
  }
  const request = feedingClockRequest(userId);
  try {
    const { rpc } = require("@/utils/rpc") as typeof import("@/utils/rpc");
    const state = await rpc<TimeZoneState>("set_feeding_time_zone", {
      p_time_zone: deviceZone,
    });
    if (
      activeUserId !== userId ||
      !state ||
      !isCurrentFeedingClockRequest(userId, request)
    ) return false;
    if (state.ok !== false && isIanaTimeZone(state.feeding_time_zone)) {
      lastRegisteredZone = deviceZone;
    }
    return await applyFeedingStateTimeZone(userId, state);
  } catch {
    // Older backends do not have the RPC yet; Eastern remains the safe clock.
    return false;
  }
}
