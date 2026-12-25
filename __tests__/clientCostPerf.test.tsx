import React from "react";
import TestRenderer, { act } from "react-test-renderer";

let authCallback: ((event: string, session: unknown) => void) | null = null;
const mockGetSession = jest.fn();
const mockRpc = jest.fn();
const mockFrom = jest.fn();

jest.mock("expo-router/react-navigation", () => ({
  useFocusEffect: (cb: () => void) => {
    const react = require("react");
    react.useEffect(() => {
      cb();
    }, [cb]);
  },
}));

jest.mock("@/utils/supabase", () => ({
  supabase: {
    auth: {
      getSession: (...args: unknown[]) => mockGetSession(...args),
      onAuthStateChange: jest.fn((cb: (event: string, session: unknown) => void) => {
        authCallback = cb;
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      }),
    },
    rpc: (...args: unknown[]) => mockRpc(...args),
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

jest.mock("@/utils/rpc", () => ({
  rpc: (...args: unknown[]) => mockRpc(...args),
}));

import { FeatureFlagsProvider, useFeatureFlagState } from "@/hooks/useFeatureFlags";
import { resetTitlesCatalogCacheForTests, useTitles, type UseTitles } from "@/hooks/useTitles";
import { fetchFeedingState } from "@/utils/dig";
import {
  invalidateBountyReadyCount,
  subscribeBountyReadyInvalidation,
} from "@/utils/bounties";

describe("client cost & perf regressions", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    authCallback = null;
    resetTitlesCatalogCacheForTests();
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: "u1" } } } });
  });

  it("FeatureFlagsProvider fetches once on boot after getSession and ignores INITIAL_SESSION / TOKEN_REFRESHED", async () => {
    mockRpc.mockResolvedValue({ world_boss: true });
    let state: { visible: boolean; loaded: boolean } = { visible: false, loaded: false };
    function Probe() {
      state = useFeatureFlagState("world_boss");
      return null;
    }
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(
        <FeatureFlagsProvider>
          <Probe />
        </FeatureFlagsProvider>,
      );
    });
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(state).toEqual({ visible: true, loaded: true });

    // INITIAL_SESSION and hourly TOKEN_REFRESHED must NOT re-fetch feature_flags
    await act(async () => {
      authCallback?.("INITIAL_SESSION", { user: { id: "u1" } });
      authCallback?.("TOKEN_REFRESHED", { user: { id: "u1" } });
    });
    expect(mockRpc).toHaveBeenCalledTimes(1);

    // Real sign-in/sign-out DOES re-fetch
    await act(async () => {
      authCallback?.("SIGNED_IN", { user: { id: "u2" } });
    });
    expect(mockRpc).toHaveBeenCalledTimes(2);
    act(() => tree.unmount());
  });

  it("useTitles caches the static titles catalog across repeat refreshes", async () => {
    const tablesHit: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      tablesHit.push(table);
      const result = {
        data:
          table === "titles"
            ? [{ id: "t1", name: "Founder", placement: "prefix", description: "Early pig", source: null }]
            : [{ title_id: "t1", titles: { id: "t1", name: "Founder", placement: "prefix", description: "Early pig", source: null } }],
        error: null,
      };
      const query: Record<string, unknown> = {};
      for (const m of ["select", "eq", "returns"]) query[m] = () => query;
      query.then = (resolve: (v: unknown) => void) => Promise.resolve(result).then(resolve);
      return query;
    });

    let hook!: UseTitles;
    function Probe() {
      hook = useTitles("u1");
      return null;
    }
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(<Probe />);
    });
    expect(tablesHit.filter((t) => t === "titles")).toHaveLength(1);
    expect(hook.catalog).toHaveLength(1);
    expect(hook.owned).toHaveLength(1);

    // Repeat refresh reuses cached static titles catalog (0 additional `titles` queries)
    await act(async () => {
      await hook.refresh();
    });
    expect(tablesHit.filter((t) => t === "titles")).toHaveLength(1);
    expect(tablesHit.filter((t) => t === "user_titles")).toHaveLength(2);
    act(() => tree.unmount());
  });

  it("fetchFeedingState coalesces concurrent in-flight calls into one RPC", async () => {
    let resolveRpc!: (v: unknown) => void;
    mockRpc.mockReturnValue(
      new Promise((r) => {
        resolveRpc = r;
      }),
    );
    const p1 = fetchFeedingState(null);
    const p2 = fetchFeedingState(null);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    resolveRpc({ window_index: 7, window_ends_at: "2026-12-25T02:00:00Z", dug: false, crew_dug: [] });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1?.window_index).toBe(7);
    expect(r2?.window_index).toBe(7);
  });

  it("bounty invalidation bus notifies active subscribers and cleans up on unsubscribe", () => {
    const fn = jest.fn();
    const unsub = subscribeBountyReadyInvalidation(fn);
    invalidateBountyReadyCount();
    expect(fn).toHaveBeenCalledTimes(1);
    unsub();
    invalidateBountyReadyCount();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
