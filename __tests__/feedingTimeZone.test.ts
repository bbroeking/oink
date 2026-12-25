const mockGetItem = jest.fn();
const mockSetItem = jest.fn();
const mockRpc = jest.fn();

jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: (...args: unknown[]) => mockGetItem(...args),
    setItem: (...args: unknown[]) => mockSetItem(...args),
  },
}));
jest.mock("../utils/rpc", () => ({
  rpc: (...args: unknown[]) => mockRpc(...args),
}));

import {
  applyEffectiveFeedingTimeZone,
  feedingTimeZone,
  hydrateFeedingTimeZone,
  registerDeviceFeedingTimeZone,
  resetFeedingTimeZoneSession,
  zonedCivilParts,
  zonedCivilToEpochMs,
} from "../utils/feedingTimeZone";

beforeEach(() => {
  mockGetItem.mockReset();
  mockSetItem.mockReset();
  mockRpc.mockReset();
  resetFeedingTimeZoneSession();
});

describe("IANA civil-time conversion", () => {
  test("uses PostgreSQL's later instant in a fall-back fold", () => {
    const instant = zonedCivilToEpochMs(
      { year: 2026, month: 11, day: 1, hour: 1, minute: 30 },
      "America/New_York",
    );
    expect(new Date(instant).toISOString()).toBe("2026-11-01T06:30:00.000Z");
  });

  test("moves a missing spring-forward time through the gap", () => {
    const instant = zonedCivilToEpochMs(
      { year: 2026, month: 3, day: 8, hour: 2, minute: 30 },
      "America/New_York",
    );
    expect(zonedCivilParts(instant, "America/New_York")).toMatchObject({
      year: 2026,
      month: 3,
      day: 8,
      hour: 3,
      minute: 30,
    });
  });
});

describe("effective feeding timezone lifecycle", () => {
  test("hydrates a per-user effective zone and resets between accounts", async () => {
    mockGetItem.mockResolvedValue("Europe/London");
    await hydrateFeedingTimeZone("pig-a");
    expect(feedingTimeZone()).toBe("Europe/London");
    expect(mockGetItem).toHaveBeenCalledWith("feeding_time_zone_v1:pig-a");

    resetFeedingTimeZoneSession("pig-b");
    expect(feedingTimeZone()).toBe("America/New_York");
  });

  test("uses the server effective zone, never the pending/device zone", async () => {
    resetFeedingTimeZoneSession("pig-a");
    mockRpc.mockResolvedValue({
      ok: true,
      feeding_time_zone: "America/New_York",
      pending_feeding_time_zone: "America/Los_Angeles",
      pending_effective_at: "2026-09-14T00:00:00Z",
    });
    await registerDeviceFeedingTimeZone("pig-a");
    expect(mockRpc).toHaveBeenCalledWith("set_feeding_time_zone", {
      p_time_zone: expect.any(String),
    });
    expect(feedingTimeZone()).toBe("America/New_York");
    expect(mockSetItem).toHaveBeenCalledWith(
      "feeding_time_zone_v1:pig-a",
      "America/New_York",
    );
  });

  test("a missing pre-migration RPC keeps the safe Eastern default", async () => {
    resetFeedingTimeZoneSession("pig-a");
    mockRpc.mockRejectedValue(new Error("missing function"));
    await expect(registerDeviceFeedingTimeZone("pig-a")).resolves.toBe(false);
    expect(feedingTimeZone()).toBe("America/New_York");
  });

  test("rejects malformed zones", () => {
    expect(applyEffectiveFeedingTimeZone("Mars/Olympus_Mons")).toBe(false);
    expect(feedingTimeZone()).toBe("America/New_York");
  });
});


test("late timezone registration cannot overwrite a newer effective zone", async () => {
  resetFeedingTimeZoneSession("pig-a");
  let resolve!: (value: { feeding_time_zone: string }) => void;
  mockRpc.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
  const older = registerDeviceFeedingTimeZone("pig-a");
  mockRpc.mockResolvedValueOnce({ feeding_time_zone: "Europe/London" });
  await registerDeviceFeedingTimeZone("pig-a");
  resolve({ feeding_time_zone: "America/New_York" });
  await expect(older).resolves.toBe(false);
  expect(feedingTimeZone()).toBe("Europe/London");
});

test("cache hydration cannot overwrite a zone already confirmed by the server", async () => {
  resetFeedingTimeZoneSession("pig-a");
  let resolve!: (value: string) => void;
  mockGetItem.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
  const hydration = hydrateFeedingTimeZone("pig-a");
  mockRpc.mockResolvedValueOnce({ feeding_time_zone: "Europe/London" });
  await registerDeviceFeedingTimeZone("pig-a");
  resolve("America/New_York");
  await hydration;
  expect(feedingTimeZone()).toBe("Europe/London");
});

test("zonedCivilToEpochMs matches reference scan across DST gaps, folds, and diverse zones", () => {
  const { zonedCivilToEpochMs, zonedCivilParts } = require("@/utils/feedingTimeZone");
  const stamp = (c: { year: number; month: number; day: number; hour: number; minute: number; second?: number }) =>
    Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute, c.second ?? 0);

  // Reference ±36h scan (exact PostgreSQL AT TIME ZONE semantics)
  const reference = (
    civil: { year: number; month: number; day: number; hour: number; minute: number; second?: number },
    zone: string,
  ) => {
    const wanted = stamp(civil);
    const offsets = new Set<number>();
    for (let hours = -36; hours <= 36; hours += 6) {
      const sample = wanted + hours * 3600000;
      offsets.add(stamp(zonedCivilParts(sample, zone)) - sample);
    }
    const candidates = [...offsets]
      .map((offset) => wanted - offset)
      .filter((candidate) => stamp(zonedCivilParts(candidate, zone)) === wanted)
      .sort((a, b) => a - b);
    if (candidates.length > 0) return candidates[candidates.length - 1];
    const before = wanted - 36 * 3600000;
    return wanted - (stamp(zonedCivilParts(before, zone)) - before);
  };

  const zones = [
    "America/New_York",
    "America/Los_Angeles",
    "Europe/London",
    "Australia/Lord_Howe",
    "Pacific/Auckland",
    "UTC",
  ];
  // Check transition dates (spring gap, fall fold, winter, summer) across every hour 0..23
  const dates: [number, number, number][] = [
    [2026, 1, 15],
    [2026, 3, 8],  // US spring forward
    [2026, 3, 29], // Europe spring forward
    [2026, 4, 5],  // AU/NZ fall back
    [2026, 7, 15],
    [2026, 9, 27], // NZ spring forward
    [2026, 10, 4], // AU spring forward
    [2026, 10, 25], // Europe fall back
    [2026, 11, 1], // US fall back
  ];

  for (const zone of zones) {
    for (const [year, month, day] of dates) {
      for (let hour = 0; hour < 24; hour++) {
        for (const minute of [0, 30]) {
          const civil = { year, month, day, hour, minute };
          expect(zonedCivilToEpochMs(civil, zone)).toBe(reference(civil, zone));
        }
      }
    }
  }
});

describe("steady-state feeding timezone registration skip", () => {
  test("skips redundant set_feeding_time_zone RPCs when device zone is unchanged", async () => {
    resetFeedingTimeZoneSession("pig-a");
    mockRpc.mockResolvedValue({
      ok: true,
      feeding_time_zone: "America/New_York",
      pending_feeding_time_zone: null,
      pending_effective_at: null,
    });
    await registerDeviceFeedingTimeZone("pig-a");
    await registerDeviceFeedingTimeZone("pig-a");
    expect(mockRpc).toHaveBeenCalledTimes(1);

    // Account reset clears the in-process skip cache.
    resetFeedingTimeZoneSession("pig-b");
    await registerDeviceFeedingTimeZone("pig-b");
    expect(mockRpc).toHaveBeenCalledTimes(2);
  });

  test("retries after a failed or ok:false response and re-registers when pending transition elapses", async () => {
    resetFeedingTimeZoneSession("pig-a");
    mockRpc
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ok: false, reason: "unauthenticated" })
      .mockResolvedValueOnce({
        ok: true,
        feeding_time_zone: "America/New_York",
        pending_feeding_time_zone: "America/Los_Angeles",
        pending_effective_at: new Date(Date.now() - 1000).toISOString(),
      })
      .mockResolvedValueOnce({
        ok: true,
        feeding_time_zone: "America/Los_Angeles",
        pending_feeding_time_zone: null,
        pending_effective_at: null,
      });

    await registerDeviceFeedingTimeZone("pig-a");
    await registerDeviceFeedingTimeZone("pig-a");
    await registerDeviceFeedingTimeZone("pig-a");
    // Pending effective_at already elapsed -> must NOT skip!
    await registerDeviceFeedingTimeZone("pig-a");
    expect(mockRpc).toHaveBeenCalledTimes(4);
    expect(feedingTimeZone()).toBe("America/Los_Angeles");
  });
});
