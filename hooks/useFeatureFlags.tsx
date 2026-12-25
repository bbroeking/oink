// Server-driven feature flags — the runtime replacement for the compile-time
// constants in constants/featureFlags.ts. The effective on/off for a key is
// resolved server-side by the feature_flags() RPC (global default in app_config,
// overridden per-user via profiles.feature_overrides — see
// supabase/migrations/20260692000000_feature_flags.sql), so a dark-launched
// surface can be flipped remotely and targeted at one tester without a rebuild.
//
// The provider is mounted at the app root (app/_layout.tsx) so every screen can
// read a flag with useFeatureFlag("key"). It fetches once on mount and refetches
// on auth changes, because per-user overrides differ by signed-in account.
//
// SAFE DEFAULT: while flags are still loading (or the RPC fails), every flag
// reads false for remotely gated features — a dark-launched surface never flashes before the server confirms
// access. Guards that must tell "loading" apart from "off" use useFeatureFlagState.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { supabase } from "@/utils/supabase";
import { rpc } from "@/utils/rpc";

// Add a key here as each dark-launched surface moves to a server flag. The
// string must match an app_config.key seeded by a migration.
//   world_boss      — The Great Hunger server-wide co-op event (intro + raid).
//                     Since 2026-07-03 this IS the "Season 1 exists" switch;
//                     read it ONLY through hooks/useSeason1Active.ts.
//   season1_finale  — the SEASON-0 end reveal: beta founder rewards recap
//                     (20260704400000). LEGACY NAME: the key predates the
//                     2026-07-06 renumber (greedy/generous era = Season 0,
//                     The Great Hunger = Season 1). Shipped build 103 reads
//                     this exact string — never rename it.
//   snout_deep      — the three-layer press-your-luck Truffle Patch
//                     (20260913060000). The SERVER decides the dig's mode at
//                     open_rooting (the same per-user merge); the client reads
//                     this only to route the uncrewed lane in useDigEntry.
//   multiplayer     — matchmade play (20261004230000): the Play door, invites
//                     and the Render play server. Read it ONLY through
//                     usePlayEnabled() in hooks/useMultiplayer.tsx; while it
//                     reads false the app never opens a socket to the server.
export type FeatureFlagKey =
  "world_boss" | "season1_finale" | "rewarded_ads" | "snout_deep" | "multiplayer";

type FlagMap = Partial<Record<FeatureFlagKey, boolean>>;

type FeatureFlagsValue = {
  flags: FlagMap;
  loaded: boolean;
  refresh: () => Promise<void>;
};

const FeatureFlagsContext = createContext<FeatureFlagsValue>({
  flags: {},
  loaded: false,
  refresh: async () => {},
});

export function FeatureFlagsProvider({ children }: { children: ReactNode }) {
  const [flags, setFlags] = useState<FlagMap>({});
  const [loaded, setLoaded] = useState(false);

  const fetchGeneration = useRef(0);
  const refresh = useCallback(async () => {
    const generation = ++fetchGeneration.current;
    const data = await rpc<FlagMap>("feature_flags");
    if (generation !== fetchGeneration.current) return;
    setFlags(data ?? {});
    setLoaded(true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    // Wait for local session hydration before the single boot fetch so per-user
    // overrides are resolved on the first RPC instead of racing anon → INITIAL_SESSION.
    void supabase.auth.getSession().finally(() => {
      if (!cancelled) void refresh();
    });
    // Per-user overrides depend on the signed-in account, so re-resolve on
    // real account transitions only (ignore INITIAL_SESSION and hourly TOKEN_REFRESHED).
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "INITIAL_SESSION" || event === "TOKEN_REFRESHED") return;
      if (event === "SIGNED_OUT" || event === "SIGNED_IN") {
        setFlags({});
        setLoaded(false);
      }
      void refresh();
    });
    return () => {
      cancelled = true;
      data.subscription.unsubscribe();
    };
  }, [refresh]);

  const value = useMemo(
    () => ({ flags, loaded, refresh }),
    [flags, loaded, refresh],
  );

  return (
    <FeatureFlagsContext.Provider value={value}>
      {children}
    </FeatureFlagsContext.Provider>
  );
}

// The effective on/off for a flag. Loading / failure → false (safe default).
export function useFeatureFlag(key: FeatureFlagKey): boolean {
  const { flags } = useContext(FeatureFlagsContext);
  return !!flags[key];
}

// For guards that must distinguish "still loading" from "off" — e.g. a screen
// deciding whether to redirect away should wait for `loaded` before bouncing,
// or a deep link into a Brian-only surface would flash-redirect on cold start.
export function useFeatureFlagState(key: FeatureFlagKey): {
  visible: boolean;
  loaded: boolean;
} {
  const { flags, loaded } = useContext(FeatureFlagsContext);
  return { visible: !!flags[key], loaded };
}
