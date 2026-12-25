import { DefaultTheme, ThemeProvider } from "expo-router/react-navigation";
import { useFonts } from "expo-font";
import { Fredoka_600SemiBold } from "@expo-google-fonts/fredoka/600SemiBold";
import { Fredoka_700Bold } from "@expo-google-fonts/fredoka/700Bold";
import { Nunito_600SemiBold } from "@expo-google-fonts/nunito/600SemiBold";
import { Nunito_700Bold } from "@expo-google-fonts/nunito/700Bold";
import { Nunito_800ExtraBold } from "@expo-google-fonts/nunito/800ExtraBold";
import { Nunito_900Black } from "@expo-google-fonts/nunito/900Black";
import { Caprasimo_400Regular } from "@expo-google-fonts/caprasimo/400Regular";
import { PatrickHand_400Regular } from "@expo-google-fonts/patrick-hand/400Regular";
import { Stack, router } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import Constants from "expo-constants";
import { useEffect, useState, useRef, useCallback } from "react";
import { AppState, LogBox, Linking, Platform } from "react-native";
import "react-native-reanimated";
import type { AchievementRow } from "@/constants/achievement_types";

// Silence the bridgeless-Fabric "Unsupported dashed / dotted border
// style" warning. RN's new architecture refuses dashed borders on
// iOS, and 13 call sites across the app print this on every render —
// which the dev server buffers as JSON-RPC frames, OOM'ing Metro
// after a few hours of an open dev session. Dashed borders degrade
// gracefully to solid; the visual hit is small, the OOM-prevention
// is large. Replace with a real SVG <DashedDivider /> when we have
// the cycles.
// "Invalid Refresh Token": benign, self-healing startup noise. On launch
// auth-js's _recoverAndRefresh() tries to refresh a persisted session; if the
// stored refresh token was already rotated/expired (a stale session left in
// storage — common after reusing a sim/dev build) the server returns "Refresh
// Token Not Found". auth-js logs it via console.error AND immediately clears
// the session (_removeSession), so we're cleanly signed out — nothing to fix.
// A getSession().catch() can't intercept it (the error is emitted inside the
// library during init, not by our call), so we suppress the dev-only LogBox
// toast here instead. Dev-only: LogBox is a no-op in production.
LogBox.ignoreLogs([
  "Unsupported dashed",
  "Unsupported dotted",
  "Invalid Refresh Token",
]);
import * as Sentry from "@sentry/react-native";
import * as Notifications from "expo-notifications";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "@/utils/supabase";
import { setFieldGuideUser } from "@/utils/fieldGuide";
import { fetchUsernamesById } from "@/utils/profiles";
import { rpc } from "@/utils/rpc";
import { seasonTheme } from "@/utils/seasonTheme";
import {
  planTapRoute,
  responseConsumeKey,
  tapTargetFromResponse,
  LAST_NOTIF_RESPONSE_KEY,
  type PushTapTarget,
} from "@/utils/notificationRouting";
import {
  launchEventSourcesSucceeded,
  toWhileAwaySystemEvent,
  type WhileAwayEvent,
} from "@/utils/whileAway";
import {
  AlignmentSchismModal,
  type SchismSide,
} from "@/components/AlignmentSchismModal";
import {
  JudgementDayModal,
  type FinaleResult,
} from "@/components/JudgementDayModal";
import { WhileAwayModal } from "@/components/WhileAwayModal";
import {
  AchievementDigestModal,
  type UnlockedAchievement,
} from "@/components/AchievementDigestModal";
import { GreatHungerIntroModal } from "@/components/GreatHungerIntroModal";
import { FeatureFlagsProvider } from "@/hooks/useFeatureFlags";
import { MultiplayerProvider } from "@/hooks/useMultiplayer";
import { useSeason1Active } from "@/hooks/useSeason1Active";
import { PurchaseToastHost, showAppToast } from "@/components/PurchaseToast";
import { RitualBubbleHost } from "@/components/ui/RitualBubble";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  PopupQueueProvider,
  usePopupSlot,
  usePopupHold,
  usePopupActive,
  usePopupHeld,
  useUnmanagedModalHold,
  POPUP_TEARDOWN_MS,
  POPUP_HANDOFF_GAP_MS,
  releasePopupThenNavigate,
} from "@/components/ui/PopupQueue";
import {
  PENDING_REFERRAL_CODE_KEY,
  parseReferralCodeFromUrl,
  redeemReferralCode,
  referralErrorMessage,
} from "@/utils/referrals";
import {
  PENDING_REDEMPTION_CODE_KEY,
  parseRedemptionPayload,
} from "@/utils/redemption";
import {
  markCeremonyShown,
  ceremonyShownThisSession,
} from "@/utils/ceremonyGate";
import { POPUP_PRIORITIES } from "@/constants/popupPriorities";
import { PigFriendsLaunchModal } from "@/components/PigFriendsLaunchModal";
import { HabitatExpansionDiscovery } from "@/components/habitat/HabitatExpansionDiscovery";
import { OFFERING_IDS, presentPaywall } from "@/utils/iap";
import { UI_COLORS } from "@/constants/theme";
import { useMotionPolicy } from "@/hooks/useMotionPolicy";
import type { SounderMessageRow } from "@/utils/sounderMessages";
import { useFeedingTimeZoneRegistration } from "@/hooks/useFeedingTimeZoneRegistration";
import { useHalloweenLoginGift } from "@/hooks/useHalloweenLoginGift";
import { HalloweenLoginGiftModal } from "@/components/HalloweenLoginGift";
import { ROSIE_COSTUME_FIT_BY_ID } from "@/features/cards/data/costumeFits";
import type { RosieCostumeFit } from "@/features/cards/data/costumeFits";
import type { HalloweenLoginGiftReceipt } from "@/features/cards/domain/halloweenLoginGift";

// Initialize Sentry as early as possible. Gated on DSN env var so dev
// without a project still works.
const SENTRY_DSN = process.env.EXPO_PUBLIC_SENTRY_DSN;
if (SENTRY_DSN && !__DEV__) {
  Sentry.init({
    dsn: SENTRY_DSN,
    // Send errors but don't trace every interaction — costs add up
    tracesSampleRate: 0.1,
    enableNative: true,
  });
}

SplashScreen.preventAutoHideAsync();

// The paper-craft UI is deliberately light-only. Keep React Navigation's
// transition surfaces, cards, labels, and notification accent on the same
// semantic palette so system appearance cannot flash a dark route between
// cream screens.
const APP_NAV_THEME = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: UI_COLORS.action,
    background: UI_COLORS.canvas,
    card: UI_COLORS.surface,
    text: UI_COLORS.textPrimary,
    border: UI_COLORS.separator,
    notification: UI_COLORS.dangerText,
  },
};

// Read the value embedded in the installed native binary. Expo config can be
// changed by an update, so it is not authoritative for a server build gate.
// Expo Go and web have no eligible installed build and stay dark.
function installedNativeBuild(): number {
  const raw = Platform.OS === "ios"
    ? Constants.platform?.ios?.buildNumber
    : Platform.OS === "android"
      ? Constants.platform?.android?.versionCode
      : null;
  const value = typeof raw === "number"
    ? raw
    : typeof raw === "string" && /^\d+$/.test(raw)
      ? Number(raw)
      : 0;
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

const HALLOWEEN_GIFT_NATIVE_BUILD = installedNativeBuild();
const HALLOWEEN_GIFT_FIT_POLICY_VERSION = 1;

interface HalloweenGiftPresentation {
  userId: string;
  receipt: HalloweenLoginGiftReceipt;
  fit: RosieCostumeFit;
}

function RootLayoutInner() {
  const [loaded] = useFonts({
    SpaceMono: require("../assets/fonts/SpaceMono-Regular.ttf"),
    Fredoka_600SemiBold,
    Fredoka_700Bold,
    Nunito_600SemiBold,
    Nunito_700Bold,
    Nunito_800ExtraBold,
    Nunito_900Black,
    Caprasimo_400Regular,
    PatrickHand_400Regular,
  });
  const motion = useMotionPolicy();
  const [authChecked, setAuthChecked] = useState(false);
  // Session identity for the launch-popup polls. Root had NO onAuthStateChange,
  // so the polls keyed on [authChecked] alone: on a reinstall getSession
  // resolves null (authChecked flips true, every poll runs userless and no-ops),
  // then the user signs in and the polls never re-fire — schism/finale/
  // While-Away/achievements stay silent the whole session (issue #11). This id
  // changes when a session appears, and the polls key on it so they re-run on
  // sign-in. Idempotent: a warm launch resolves the same id exactly once (the
  // INITIAL_SESSION event repeats the same value, so React bails the re-render),
  // so already-signed-in launches still poll once, never twice. Re-armed wants
  // still queue behind the onboarding usePopupHold (app/(tabs)/_layout.tsx) —
  // arming only sets state; the queue holds it off the storybook.
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  useFeedingTimeZoneRegistration(sessionUserId);
  const halloweenGift = useHalloweenLoginGift({
    userId: sessionUserId,
    enabled:
      authChecked && !!sessionUserId && HALLOWEEN_GIFT_NATIVE_BUILD > 0,
    clientBuild: HALLOWEEN_GIFT_NATIVE_BUILD,
    fitPolicyVersion: HALLOWEEN_GIFT_FIT_POLICY_VERSION,
  });
  const [halloweenGiftPresentation, setHalloweenGiftPresentation] =
    useState<HalloweenGiftPresentation | null>(null);
  const [halloweenGiftClosing, setHalloweenGiftClosing] = useState(false);
  const [halloweenGiftDeferredUser, setHalloweenGiftDeferredUser] = useState<
    string | null
  >(null);
  const halloweenGiftTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const reportedInvalidHalloweenReceipts = useRef(new Set<string>());
  const activeHalloweenGiftPresentation =
    halloweenGiftPresentation?.userId === sessionUserId
      ? halloweenGiftPresentation
      : null;
  // Season 1 co-op dig visibility — gates the "start a Sounder" launch nudge.
  const coopDig = useSeason1Active();
  // Season 0: pending alignment-schism reveal. Set by the polling
  // effect below when a user first crosses ±25 alignment.
  const [schism, setSchism] = useState<{
    side: SchismSide;
    score: number;
    milestone: 25 | 50 | 100;
  } | null>(null);
  // Season 0 finale: pending Judgement Day verdict.
  const [finale, setFinale] = useState<FinaleResult | null>(null);
  // "While you were away" — bless/curse received since last launch.
  const [rituals, setRituals] = useState<WhileAwayEvent[] | null>(null);
  // The away-seen marker is written on modal DISMISS, not at fetch time —
  // writing at fetch meant a wedge/force-kill before the player saw the
  // modal permanently ate the batch (issue #8). Fetch stashes the value
  // here; the WhileAwayModal onDismiss persists it.
  const pendingAwaySeenRef = useRef<string | null>(null);
  // Earned-but-unseen achievements, shown as one compact digest.
  const [achievements, setAchievements] = useState<UnlockedAchievement[]>([]);
  // The Great Hunger (Season 1) intro cinematic. The tale must tell itself on
  // the MAIN page at login (not only on the Season tab), so the FIRST-VIEW
  // auto-present is owned here at root — same gating as the old
  // season-tab effect (world_boss flag + not-yet-stamped s2_intro_seen:{uid}).
  // The Season tab keeps only the manual "Hear the tale again" replay path.
  // hungerIntroUid carries the user id so the dismiss handler can stamp.
  const [hungerIntro, setHungerIntro] = useState(false);
  const [hungerIntroUid, setHungerIntroUid] = useState<string | null>(null);
  const [pigFriendsLaunch, setPigFriendsLaunch] = useState(false);
  const [pigFriendsLaunchUid, setPigFriendsLaunchUid] = useState<string | null>(
    null,
  );
  const [pigFriendsMember, setPigFriendsMember] = useState(false);
  // The two deep-link decision prompts (apply a friend's referral code; claim a
  // stashed Golden Ticket). NOT launch popups — each is driven by a link the
  // player just tapped, so it shows on arrival rather than queueing behind the
  // launch chain. They are unmanaged native Modals all the same, so they take
  // the useUnmanagedModalHold latch: while one is up the queue admits nothing
  // and drains anything presented (the iOS #50152 wedge).
  const [pendingReferralCode, setPendingReferralCode] = useState<string | null>(
    null,
  );
  const [pendingRedemptionCode, setPendingRedemptionCode] = useState<
    string | null
  >(null);
  useUnmanagedModalHold(!!pendingReferralCode || !!pendingRedemptionCode);

  // Global popup queue slots — every launch popup goes through PopupQueue so
  // only one shows at a time (across root AND the Barn tab). Lower priority
  // number shows first when several are pending.
  const schismSlot = usePopupSlot("schism", !!schism, POPUP_PRIORITIES.schism);
  const finaleSlot = usePopupSlot("finale", !!finale, POPUP_PRIORITIES.finale);
  const ritualsSlot = usePopupSlot(
    "rituals",
    !!rituals,
    POPUP_PRIORITIES.rituals,
  );
  const halloweenGiftSlot = usePopupSlot(
    "halloweenLoginGift",
    !!activeHalloweenGiftPresentation &&
      !halloweenGiftClosing &&
      halloweenGiftDeferredUser !== sessionUserId,
    POPUP_PRIORITIES.halloweenLoginGift,
  );
  // Suppressed for the session if a ceremony (recap / hungerIntro) fired —
  // the digest surfaces next login instead (flip-day stacking ceiling).
  const achievementsSlot = usePopupSlot(
    "achievements",
    achievements.length > 0 && !ceremonyShownThisSession(),
    POPUP_PRIORITIES.achievements,
  );
  // The flip-day ceremony chain is recap (seasonEnd, pri 25 in season.tsx) →
  // intro (pri 27): slotting the intro just ABOVE the recap guarantees it can
  // never co-present over the recap on the season-flip login.
  const hungerIntroSlot = usePopupSlot(
    "hungerIntro",
    hungerIntro,
    POPUP_PRIORITIES.hungerIntro,
  );
  const pigFriendsSlot = usePopupSlot(
    "pigFriendsLaunch",
    pigFriendsLaunch,
    POPUP_PRIORITIES.pigFriendsLaunch,
  );
  // The moment a ceremony PRESENTS (not on dismiss), latch the session gate so
  // the achievement digest holds its `want` for next login
  // (flip-day stacking ceiling — SKILL.md 2026-07-11).
  useEffect(() => {
    if (hungerIntroSlot.visible) markCeremonyShown();
  }, [hungerIntroSlot.visible]);
  useEffect(() => {
    if (pigFriendsSlot.visible) markCeremonyShown();
  }, [pigFriendsSlot.visible]);

  // Resolve only the exact server receipt into a reviewed local fit. Unknown or
  // mismatched content is reported and kept dark; the client never substitutes
  // or randomizes a reward.
  useEffect(() => {
    const receipt = halloweenGift.receipt;
    const userId = sessionUserId;
    if (!receipt || !userId) return;
    const fit = ROSIE_COSTUME_FIT_BY_ID.get(receipt.costumeId);
    if (!fit || fit.cardId !== receipt.cardId) {
      if (!reportedInvalidHalloweenReceipts.current.has(receipt.receiptId)) {
        reportedInvalidHalloweenReceipts.current.add(receipt.receiptId);
        Sentry.captureMessage("Halloween login gift receipt has no matching reviewed fit", {
          level: "error",
          tags: { receiptId: receipt.receiptId },
        });
      }
      return;
    }
    setHalloweenGiftPresentation({ userId, receipt, fit });
  }, [halloweenGift.receipt, sessionUserId]);

  // "Later" is scoped to one authenticated login session. A sign-out/account
  // switch re-arms the durable unacknowledged receipt on the next session.
  useEffect(() => {
    setHalloweenGiftDeferredUser(null);
    setHalloweenGiftClosing(false);
    if (!sessionUserId) setHalloweenGiftPresentation(null);
  }, [sessionUserId]);

  useEffect(
    () => () => {
      for (const timer of halloweenGiftTimers.current) clearTimeout(timer);
      halloweenGiftTimers.current = [];
    },
    [],
  );

  const finishHalloweenGift = useCallback(
    (presentation: HalloweenGiftPresentation) => {
      setHalloweenGiftClosing(true);
      halloweenGiftSlot.release();
      halloweenGiftTimers.current.push(
        setTimeout(() => {
          setHalloweenGiftPresentation((current) =>
            current?.userId === presentation.userId &&
            current.receipt.receiptId === presentation.receipt.receiptId
              ? null
              : current,
          );
          setHalloweenGiftClosing(false);
        }, POPUP_TEARDOWN_MS),
      );
    },
    [halloweenGiftSlot],
  );

  const deferHalloweenGift = useCallback(() => {
    const presentation = activeHalloweenGiftPresentation;
    if (!presentation || halloweenGiftClosing) return;
    setHalloweenGiftDeferredUser(presentation.userId);
    finishHalloweenGift(presentation);
  }, [activeHalloweenGiftPresentation, finishHalloweenGift, halloweenGiftClosing]);

  const acknowledgePresentedHalloweenGift = useCallback(async () => {
    const presentation = activeHalloweenGiftPresentation;
    if (!presentation || halloweenGiftClosing) return false;
    const acknowledged = await halloweenGift.acknowledge();
    if (
      !acknowledged ||
      sessionUserId !== presentation.userId ||
      halloweenGiftPresentation?.receipt.receiptId !==
        presentation.receipt.receiptId
    ) {
      return false;
    }
    finishHalloweenGift(presentation);
    return true;
  }, [
    activeHalloweenGiftPresentation,
    finishHalloweenGift,
    halloweenGift,
    halloweenGiftClosing,
    halloweenGiftPresentation?.receipt.receiptId,
    sessionUserId,
  ]);

  // Resolve the initial auth state before letting the splash drop, so we
  // transition straight into either auth or the home screen — no blank flash.
  useEffect(() => {
    supabase.auth
      .getSession()
      .then(({ data: { session } }) => {
        const uid = session?.user?.id ?? null;
        setFieldGuideUser(uid);
        setSessionUserId(uid);
      })
      .finally(() => setAuthChecked(true));
    // Re-run the launch-popup polls on sign-in (see sessionUserId above). On a
    // reinstall the poll deps below re-fire the moment a session identity
    // appears; on a warm launch the id resolves once, so nothing double-fires.
    const { data: authSub } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        const uid = session?.user?.id ?? null;
        setFieldGuideUser(uid);
        setSessionUserId(uid);
      },
    );
    return () => authSub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!authChecked || !sessionUserId) return;
    let cancelled = false;
    (async () => {
      const seenKey = `pig_friends_launch_v1_seen:${sessionUserId}`;
      const seen = await AsyncStorage.getItem(seenKey);
      if (cancelled || seen) return;
      const profile = await supabase
        .from("profiles")
        .select("is_vip")
        .eq("id", sessionUserId)
        .maybeSingle();
      if (cancelled) return;
      setPigFriendsMember(profile.data?.is_vip === true);
      setPigFriendsLaunchUid(sessionUserId);
      setPigFriendsLaunch(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [authChecked, sessionUserId]);

  // Tag the Sentry scope with the signed-in user so crashes/errors are
  // attributable (id + username) instead of anonymous — makes "Freddy and
  // Jen are having issues" something we can actually look up.
  useEffect(() => {
    if (!authChecked) return;
    if (!sessionUserId) {
      Sentry.setUser(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data: prof } = await supabase
        .from("profiles")
        .select("username")
        .eq("id", sessionUserId)
        .maybeSingle();
      if (cancelled) return;
      Sentry.setUser({
        id: sessionUserId,
        username: prof?.username ?? undefined,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [authChecked, sessionUserId]);

  // Poll check_schism_status whenever we have an authenticated user
  // AND on every transition back to foreground. The RPC is fast (PK
  // lookup + two boolean checks). If it returns a side, the modal
  // mounts and the dismiss handler clears the state + writes
  // mark_schism_seen so the user never sees the same crossing twice.
  useEffect(() => {
    if (!authChecked || !sessionUserId) return;
    let cancelled = false;
    const check = async () => {
      const r = await rpc<{
        side?: string;
        score?: number;
        milestone?: number;
      }>("check_schism_status");
      if (cancelled) return;
      if (r?.side === "angel" || r?.side === "goblin") {
        // Milestone defaults to 25 to match the pre-milestone
        // server's return shape (and pre-migration installs).
        const ms = r.milestone === 50 || r.milestone === 100 ? r.milestone : 25;
        setSchism({ side: r.side, score: r.score ?? 0, milestone: ms });
      }
    };
    check();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [authChecked, sessionUserId]);

  // Poll my_finale_result the same way — surfaces the Judgement Day
  // modal once a season has been finalized. Independent of the
  // schism poll so a finalized season shows even mid-schism.
  useEffect(() => {
    if (!authChecked || !sessionUserId) return;
    let cancelled = false;
    const check = async () => {
      const r = await rpc<{ pending?: boolean } & Partial<FinaleResult>>(
        "my_finale_result",
      );
      if (cancelled) return;
      if (r?.pending) {
        setFinale(r as FinaleResult);
      }
    };
    check();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [authChecked, sessionUserId]);

  // Great Hunger intro — first-view auto-present at login. Same gate the
  // Season tab used to own: the world_boss flag (coopDig = world_boss || DEV)
  // AND no `s2_intro_seen:{uid}` stamp yet. Queue-slotted (pri 27) so it
  // serializes behind the season-end recap on flip day and never fights it.
  useEffect(() => {
    if (!authChecked || !coopDig || !sessionUserId) return;
    let cancelled = false;
    (async () => {
      const me = sessionUserId;
      const seen = await AsyncStorage.getItem(`s2_intro_seen:${me}`);
      if (cancelled || seen) return;
      // The tale tells the Hunger BEGINNING: once a season without it is
      // active (The Feast), a new pig is never shown it. No stamp is written,
      // so a reversed flip still tells it. An unreadable season reads as
      // Season 1 (seasonTheme's fallback), which is today's behaviour.
      const active = await rpc<{ id?: string | null }>("active_season");
      if (cancelled || !seasonTheme(active?.id).hasIntroCinematic) return;
      setHungerIntroUid(me);
      setHungerIntro(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [authChecked, coopDig, sessionUserId]);

  // "While you were away" — surface blessings + curses RECEIVED
  // and trades ANSWERED since the last launch. Tracked client-side
  // via AsyncStorage (`away_seen_v1` = the newest event timestamp
  // already shown; falls back to legacy `rituals_seen_v1` for
  // upgraded installs). The events also live in the Friends-tab
  // Inbox; this is the can't-miss-it digest. Runs on auth and whenever the app
  // becomes active so a Sounder Oink sent while backgrounded is admitted by the
  // shared popup queue on the next activation.
  useEffect(() => {
    if (!authChecked || !sessionUserId) return;
    let cancelled = false;
    const check = async () => {
      const me = sessionUserId;
      if (!me || cancelled) return;
      const SEEN = "away_seen_v1";
      const LEGACY = "rituals_seen_v1";
      const since =
        (await AsyncStorage.getItem(SEEN)) ??
        (await AsyncStorage.getItem(LEGACY)) ??
        new Date().toISOString();

      // Rituals: blessings + curses where receiver = me. Preserve the
      // source error alongside its rows: an error is NOT an empty result
      // and must never advance away_seen_v1.
      const ritualSide = async (table: "blessings" | "curses") => {
        const { data, error } = await supabase
          .from(table)
          .select("kind, sender_id, sent_at")
          .eq("receiver_id", me)
          .gt("sent_at", since)
          .order("sent_at", { ascending: false })
          .limit(20);
        return { rows: data ?? [], error };
      };

      // Trades you requested that got fulfilled while you were
      // gone — celebratory because the +2N tickles already
      // landed in your barn. Pending requests aren't surfaced
      // here; those sit in the Inbox actionable band where they
      // belong (they need a tap, not a "got it" dismiss).
      const tradeSide = async () => {
        const { data, error } = await supabase
          .from("tickle_trades")
          .select("id, amount, target_id, fulfilled_at")
          .eq("requester_id", me)
          .eq("status", "fulfilled")
          .gt("fulfilled_at", since)
          .order("fulfilled_at", { ascending: false })
          .limit(20);
        // `fulfilled_at` is nullable in the schema, but this query already
        // filters status='fulfilled' AND fulfilled_at > since, so every row
        // that comes back has one. Narrow here — where the guarantee is
        // visible — rather than assert it away at the mapping site.
        const rows = (data ?? []).filter(
          (r): r is typeof r & { fulfilled_at: string } =>
            r.fulfilled_at !== null,
        );
        return { rows, error };
      };

      // System announcements — admin-issued messages that
      // persist server-side. Independent of the `since` marker
      // because the server tracks seen_at per row (so a fresh
      // install still gets every unread announcement, not just
      // ones newer than first-launch). Marked seen on modal
      // dismiss via mark_announcement_seen.
      const systemSide = () =>
        rpc<
          {
            id: number;
            kind: string;
            title: string;
            body: string;
            data: unknown;
            dispatched_at: string;
          }[]
        >("my_unseen_announcements");
      const sounderSide = () =>
        rpc<SounderMessageRow[]>("my_unshown_sounder_messages", {
          p_limit: 20,
        }).then((rows) => rows ?? []);

      const [blessingSide, curseSide, tradeResult, systemRows, sounderRows] =
        await Promise.all([
          ritualSide("blessings"),
          ritualSide("curses"),
          tradeSide(),
          systemSide(),
          sounderSide(),
        ]);
      if (cancelled) return;
      if (
        systemRows === null ||
        !launchEventSourcesSucceeded(
          [blessingSide, curseSide, tradeResult],
          systemRows,
        )
      ) {
        // Conservative retry: one failed source means the combined batch
        // is incomplete. Do not present it and, critically, do not move
        // away_seen_v1 past events the failed source may have contained.
        return;
      }

      // Normalize all events to a shared shape so we can sort + cap
      // uniformly. `ts` is the comparable timestamp; `actor_id` is
      // who to look up a display name for. System rows skip the
      // actor lookup (no sender) but carry their own title/body.
      type Norm = {
        source: "blessing" | "curse" | "trade_fulfilled" | "system" | "sounder";
        ts: string;
        actor_id?: string;
        kind?: string;
        amount?: number;
        // system-only
        announcement_id?: number;
        title?: string;
        body?: string;
        data?: unknown; // carries drive_id for trough-nudge tap-through
        // sounder-only
        message_id?: string;
        sender_username?: string | null;
        crew_name?: string;
      };
      const all: Norm[] = [
        ...blessingSide.rows.map<Norm>((r) => ({
          source: "blessing",
          ts: r.sent_at,
          actor_id: r.sender_id,
          kind: r.kind,
        })),
        ...curseSide.rows.map<Norm>((r) => ({
          source: "curse",
          ts: r.sent_at,
          actor_id: r.sender_id,
          kind: r.kind,
        })),
        ...tradeResult.rows.map<Norm>((r) => ({
          source: "trade_fulfilled",
          ts: r.fulfilled_at,
          actor_id: r.target_id,
          amount: r.amount,
        })),
        ...systemRows.map<Norm>((r) => ({
          source: "system",
          ts: r.dispatched_at,
          announcement_id: r.id,
          title: r.title,
          body: r.body,
          data: r.data,
        })),
        ...sounderRows.map<Norm>((r) => ({
          source: "sounder",
          ts: r.created_at,
          message_id: r.id,
          sender_username: r.sender_username,
          crew_name: r.crew_name,
          body: r.body,
        })),
      ];

      if (cancelled) return;
      if (all.length === 0) {
        // Advance the marker so a first launch never dredges history.
        AsyncStorage.setItem(SEEN, new Date().toISOString());
        return;
      }
      // Profile hydration only needed for rows with an actor_id
      // (rituals + trades). System rows skip this.
      const byId = await fetchUsernamesById(
        all.map((r) => r.actor_id).filter((x): x is string => !!x),
      );
      if (cancelled) return;
      all.sort((a, b) => (a.ts < b.ts ? 1 : -1));
      // Marker semantics: newest ritual/trade ts when present (system
      // rows have their own server-side seen tracking); otherwise
      // fetch-time now — system-ONLY batches must still persist a
      // marker on dismiss, or a fresh install re-anchors `since` to
      // "now" every boot and silently skips between-launch rituals.
      // Stashed here, WRITTEN on modal dismiss (see render below).
      const nonSystemNewest = all.find((r) => r.source !== "system");
      pendingAwaySeenRef.current =
        nonSystemNewest?.ts ?? new Date().toISOString();
      setRituals(
        all.map<WhileAwayEvent>((r) => {
          if (r.source === "sounder") {
            return {
              source: "sounder",
              messageId: r.message_id ?? "",
              from: r.sender_username ?? null,
              crewName: r.crew_name ?? "your Sounder",
              body: r.body ?? "",
            };
          }
          if (r.source === "system") {
            // toWhileAwaySystemEvent threads the deep-link route
            // (drive_id → Shop tab for trough nudges); rows with no
            // destination come back with route: null (non-pressable).
            return toWhileAwaySystemEvent({
              id: r.announcement_id ?? 0,
              kind: r.kind ?? "",
              title: r.title ?? "",
              body: r.body ?? "",
              data: r.data,
            });
          }
          const from = r.actor_id ? (byId.get(r.actor_id) ?? null) : null;
          if (r.source === "trade_fulfilled") {
            return { source: "trade_fulfilled", amount: r.amount ?? 0, from };
          }
          return { source: r.source, kind: r.kind ?? "", from };
        }),
      );
    };
    check();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [authChecked, sessionUserId]);

  const dismissWhileAway = (route?: string) => {
    if (!rituals) return;
    // Server-side mark-seen for any system announcements in the batch.
    // Fire-and-forget; a network miss leaves the row unseen for next launch.
    rituals.forEach((event) => {
      if (event.source === "system") {
        rpc("mark_announcement_seen", {
          announcement_id: event.announcementId,
        }).then(() => {});
      }
    });
    const sounderMessageIds = rituals
      .filter(
        (event): event is Extract<WhileAwayEvent, { source: "sounder" }> =>
          event.source === "sounder",
      )
      .map((event) => event.messageId)
      .filter(Boolean);
    if (sounderMessageIds.length > 0) {
      rpc("mark_sounder_messages_shown", {
        p_message_ids: sounderMessageIds,
      }).then(() => {});
    }
    // Persist only after the player actually saw the complete batch.
    if (pendingAwaySeenRef.current) {
      AsyncStorage.setItem("away_seen_v1", pendingAwaySeenRef.current);
      pendingAwaySeenRef.current = null;
    }
    if (route) {
      releasePopupThenNavigate({
        release: ritualsSlot.release,
        clear: () => setRituals(null),
        navigate: () => router.replace(route as never),
      });
      return;
    }
    ritualsSlot.release();
    setTimeout(() => setRituals(null), POPUP_TEARDOWN_MS);
  };

  // Achievement digest — surface achievements earned but not yet
  // seen (claimed = true, viewed_at = null) in one batch.
  // AchievementDigestModal marks the batch viewed on dismiss. Polls on
  // launch + foreground, but never clobbers an in-progress queue.
  // Gate the heavy full-catalog my_achievements() behind the indexed
  // my_unclaimed_achievement_count() check so resumes with 0 unviewed
  // achievements skip scanning progress subqueries.
  useEffect(() => {
    if (!authChecked || !sessionUserId) return;
    let cancelled = false;
    const check = async () => {
      const count = await rpc<number>("my_unclaimed_achievement_count");
      if (cancelled || typeof count !== "number" || count <= 0) return;
      const rows = (await rpc<AchievementRow[]>("my_achievements")) ?? [];
      if (cancelled) return;
      const unseen = rows
        .filter((r) => r.claimed && !r.viewed_at)
        .sort((a, b) => a.display_order - b.display_order)
        .map((r) => ({
          id: r.id,
          name: r.name,
          description: r.description,
          icon: r.icon,
          reward_title_id: r.reward_title_id,
          reward_item_id: r.reward_item_id,
          reward_snouts: r.reward_snouts,
          level: r.level,
          is_top_tier: r.is_top_tier,
        }));
      setAchievements((cur) => (cur.length > 0 ? cur : unseen));
    };
    check();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [authChecked, sessionUserId]);

  // Referral deep-link handler. Universal Link
  // `https://ticklethepig.com/i/<code>` (canonical; legacy /r/<code>
  // still parses) → app:
  //   - if signed in, prompt to apply (rare; existing user
  //     opened the link by mistake; gate-cross is unlikely so
  //     misuse doesn't matter)
  //   - if not signed in, stash the code in AsyncStorage under
  //     PENDING_REFERRAL_CODE_KEY; the onboarding code-entry
  //     step reads + clears it on mount.
  // Runs against the cold-launch URL (Linking.getInitialURL) AND
  // any URL received while the app is foregrounded.
  useEffect(() => {
    let cancelled = false;

    const handle = async (url: string | null) => {
      const code = parseReferralCodeFromUrl(url);
      if (!code) return;

      // If we already have a session, prompt before applying —
      // the canonical use case is "friend forwarded their link
      // to an existing user"; almost never crosses the gate, so
      // rare misapplication is acceptable. If unauthenticated,
      // stash for onboarding to pick up.
      const { data } = await supabase.auth.getSession();
      if (cancelled) return;
      if (!data.session) {
        await AsyncStorage.setItem(PENDING_REFERRAL_CODE_KEY, code);
        return;
      }

      // The decision is the dialog mounted at the root; the outcome is a toast.
      setPendingReferralCode(code);
    };

    // Cold launch.
    Linking.getInitialURL().then(handle);
    // Foreground URL events (Universal Link tap from outside the app).
    const sub = Linking.addEventListener("url", (event) => handle(event.url));

    return () => {
      cancelled = true;
      sub.remove();
    };
  }, []);

  // Golden-Ticket redemption deep-link handler. Universal Link
  // `https://ticklethepig.com/redeem/<CODE>` (or the custom scheme
  // `ticklethepig://redeem/<CODE>`):
  //   - if signed in → push the scan-code screen with the code as a param;
  //     scan-code prefills the field and auto-submits.
  //   - if not signed in → stash under PENDING_REDEMPTION_CODE_KEY (mirror of
  //     the referral stash); scan-code redeems it after a session exists.
  // Only fires for /redeem/ links; parseRedemptionPayload returns null for
  // anything else (referral /i/ /r/ links stay owned by the handler above).
  useEffect(() => {
    let cancelled = false;

    const handle = async (url: string | null) => {
      if (!url || !/\/redeem\//i.test(url)) return;
      const code = parseRedemptionPayload(url);
      if (!code) return;

      const { data } = await supabase.auth.getSession();
      if (cancelled) return;
      if (!data.session) {
        await AsyncStorage.setItem(PENDING_REDEMPTION_CODE_KEY, code);
        return;
      }
      router.push({ pathname: "/scan-code", params: { code } });
    };

    Linking.getInitialURL().then(handle);
    const sub = Linking.addEventListener("url", (event) => handle(event.url));

    return () => {
      cancelled = true;
      sub.remove();
    };
  }, []);

  // Post-auth Golden-Ticket redemption pickup. The deep-link handler above
  // stashes a redemption code under PENDING_REDEMPTION_CODE_KEY when the tap
  // arrives signed-out (the primary booth flow: scan → install → sign up).
  // Nothing else consumes that stash, so without this the grant is silently
  // dropped. Mirror the referral deep-link pattern (confirm-then-navigate): once
  // a session exists, if a pending code is stashed, prompt and route to
  // /scan-code (which prefills + auto-submits it), then clear the key so it can
  // never re-fire later.
  useEffect(() => {
    if (!authChecked) return;
    let cancelled = false;
    (async () => {
      const code = await AsyncStorage.getItem(PENDING_REDEMPTION_CODE_KEY);
      if (cancelled || !code) return;
      const { data } = await supabase.auth.getSession();
      if (cancelled || !data.session) return;
      // Clear FIRST so this fires at most once even if the prompt is left open.
      await AsyncStorage.removeItem(PENDING_REDEMPTION_CODE_KEY);
      if (cancelled) return;
      setPendingRedemptionCode(code);
    })();
    return () => {
      cancelled = true;
    };
  }, [authChecked, sessionUserId]);

  // Push tap → deep route (spec-18). Payload `data.screen` drives where the
  // tap lands (trade/friends → Friends tab, achievements → /achievements, …);
  // routeForScreen (utils/notificationRouting) is the single source of truth so
  // the server's push `screen` values and the client router can't drift.
  //
  // Three failure modes this guards (see docs/specs/18-notification-warm-tap):
  //   1. A warm tap while a popup is presented used to router.replace UNDER the
  //      live native Modal → the iOS #50152 wedge (frozen / "crash"). We now
  //      raise a popup HOLD (drains whatever's up), wait the handoff gap, THEN
  //      navigate — but only when a popup is actually presented, so a plain tap
  //      pays no latency.
  //   2. getLastNotificationResponseAsync() replays the last tap across
  //      foregrounds/remounts/cold-launches → re-navigating instead of opening
  //      neutral. A consume-once guard keyed on the response's identifier+date
  //      (responseConsumeKey) stamps each physical tap once and skips replays.
  //   3. A tap that lands before the <Stack> mounts (cold-start read resolving,
  //      or a warm tap during the saddling/auth gate) throws in expo-router.
  //      planTapRoute defers such a tap into pendingRouteRef; the flush effect
  //      below routes it once the shell is ready.

  // Router readiness mirror — the <Stack> only mounts once `loaded && authChecked`
  // (the `return null` gate below). Refs so the async cold-start callback and
  // the warm listener read the CURRENT value, not a stale closure.
  const routerReadyRef = useRef(false);
  routerReadyRef.current = loaded && authChecked;
  const pendingRouteRef = useRef<string | null>(null);
  // While true the queue drains anything presented and admits nothing — raised
  // around a tap-navigation so we never push the Stack under a live Modal.
  const [tapRoutingHold, setTapRoutingHold] = useState(false);
  usePopupHold(tapRoutingHold);
  const popupActiveRef = useRef(false);
  popupActiveRef.current = usePopupActive();
  // An unmanaged native Modal (the Snout Deep dig, a tab sheet) holds the
  // queue. Replacing the Stack under it hides its host Modal while a sheet
  // nested inside may still be presented — iOS dismisses the sheet and strands
  // the host, invisible, eating every touch (the 2026-09-20 dig freeze). A tap
  // that lands during a hold is deferred and flushed once the hold lifts.
  const popupHeld = usePopupHeld();
  const popupHeldRef = useRef(false);
  popupHeldRef.current = popupHeld;

  const routeToPath = useCallback((path: string) => {
    if (!popupActiveRef.current) {
      // Nothing presented — no wedge risk, navigate immediately.
      router.replace(path as never);
      return;
    }
    // A popup is up: hold (drains it), wait the handoff gap for the native
    // dismissal to finish, navigate, then release the hold a teardown beat
    // later so any still-wanting slots re-admit behind us.
    setTapRoutingHold(true);
    setTimeout(() => {
      router.replace(path as never);
      setTimeout(() => setTapRoutingHold(false), POPUP_TEARDOWN_MS);
    }, POPUP_HANDOFF_GAP_MS);
  }, []);

  const routeForTap = useCallback(
    (target: PushTapTarget) => {
      const plan = planTapRoute(
        target,
        routerReadyRef.current,
        popupHeldRef.current,
      );
      if (plan.action === "ignore") return; // unknown/absent screen — no-op
      if (plan.action === "defer") {
        pendingRouteRef.current = plan.path; // fire once the shell mounts / the hold lifts
        return;
      }
      routeToPath(plan.path as string);
    },
    [routeToPath],
  );

  // Flush a deferred tap once the router shell is up and no unmanaged Modal
  // holds the queue (the latch outlives the Modal's close by the handoff gap,
  // so the flush lands after its native dismissal has begun).
  useEffect(() => {
    if (loaded && authChecked && !popupHeld && pendingRouteRef.current) {
      const path = pendingRouteRef.current;
      pendingRouteRef.current = null;
      routeToPath(path);
    }
  }, [loaded, authChecked, popupHeld, routeToPath]);

  useEffect(() => {
    // The notifications native module may be absent on a build without it
    // linked (the Android dev build before FCM is wired throws expo's
    // "not available on web / linked all the native dependencies" error).
    // Guard both entry points so the whole root layout doesn't crash on
    // mount — tap-routing is simply inert until a build with notifications
    // ships. Mirrors the try/catch posture in utils/pushNotifications.ts.
    let sub: { remove: () => void } | undefined;
    try {
      // Cold launch: the app was opened by TAPPING a push while terminated.
      // addNotificationResponseReceivedListener does NOT fire for that case, so
      // read the response that launched us — but consume-once so a persisted
      // stale response never replays on a later (non-tap) launch.
      Notifications.getLastNotificationResponseAsync()
        .then(async (res) => {
          if (!res) return;
          const key = responseConsumeKey(res);
          if (key) {
            const consumed = await AsyncStorage.getItem(
              LAST_NOTIF_RESPONSE_KEY,
            );
            if (consumed === key) return; // already routed this physical tap
            await AsyncStorage.setItem(LAST_NOTIF_RESPONSE_KEY, key);
          }
          routeForTap(tapTargetFromResponse(res));
        })
        .catch(() => {});
      // Warm/foreground taps. Stamp the consume key too, so the SAME tap replayed
      // by getLastNotificationResponseAsync on the next cold launch is skipped.
      sub = Notifications.addNotificationResponseReceivedListener((res) => {
        const key = responseConsumeKey(res);
        if (key) {
          AsyncStorage.setItem(LAST_NOTIF_RESPONSE_KEY, key).catch(() => {});
        }
        routeForTap(tapTargetFromResponse(res));
      });
    } catch {
      // Native notifications module unavailable this build — stay inert.
    }
    return () => sub?.remove();
  }, [routeForTap]);

  useEffect(() => {
    if (loaded && authChecked) {
      SplashScreen.hideAsync();
    }
  }, [loaded, authChecked]);

  if (!loaded || !authChecked) {
    return null;
  }

  return (
    <ThemeProvider value={APP_NAV_THEME}>
      {/* Declared ONCE, so a new route cannot ship React Navigation's default
			    header — a white bar carrying the technical route name in a system
			    font over a cream screen (what /auth-callback rendered on the Android
			    OAuth return). A route that genuinely wants a header opts in with a
			    themed one; the platform default is never correct here. [E13]
			    `animation` is the one transition the shell itself owns, so it is
			    where the motion policy reaches: Reduce Motion turns the push slide
			    into a crossfade rather than leaving the shell off-policy. */}
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: UI_COLORS.canvas },
          animation:
            motion.largeTransition === "crossfade" ? "fade" : "default",
        }}
      >
        <Stack.Screen name="(tabs)" />
        {/* The Barn's doors ARE its route transition: the Exterior closes its
            threshold panels, pushes this route behind them, and the interior
            swings its own doors open. The route must therefore cut with no
            native animation — and that has to be declared HERE, at the
            navigator, because the `animation: "none"` the screen sets on
            itself arrives via setOptions after the push is already sliding
            (a card with half-open doors gliding in over the closed threshold).
            (2026-09-13) */}
        <Stack.Screen
          name="barn-interior"
          options={{ animation: "none", gestureEnabled: false }}
        />
        <Stack.Screen name="+not-found" />
      </Stack>
      <StatusBar style="dark" />
      <HabitatExpansionDiscovery accountId={sessionUserId} />
      {/* Launch popups all route through the global PopupQueue. Each
			    mounts on its own state, but the NATIVE modal's `visible` is
			    driven by its queue slot, and the dismiss handlers are
			    two-phase: release() hides the modal first, the state clears
			    a POPUP_TEARDOWN_MS beat later. A presented modal is never
			    unmounted mid-flight, so the next one can't present into an
			    in-progress teardown and come up invisible (the iOS
			    "stuck/invisible" bug — see PopupQueue.tsx). */}
      {activeHalloweenGiftPresentation && (
        <HalloweenLoginGiftModal
          visible={halloweenGiftSlot.visible}
          receipt={activeHalloweenGiftPresentation.receipt}
          costume={{
            name: activeHalloweenGiftPresentation.fit.name,
            fit: activeHalloweenGiftPresentation.fit,
          }}
          busy={halloweenGift.pending}
          error={halloweenGift.error}
          onContinue={acknowledgePresentedHalloweenGift}
          onLater={deferHalloweenGift}
        />
      )}
      {schism && (
        <AlignmentSchismModal
          visible={schismSlot.visible}
          side={schism.side}
          score={schism.score}
          milestone={schism.milestone}
          onDismiss={() => {
            schismSlot.release();
            setTimeout(() => setSchism(null), POPUP_TEARDOWN_MS);
          }}
        />
      )}
      {finale && (
        <JudgementDayModal
          visible={finaleSlot.visible}
          result={finale}
          onDismiss={() => {
            finaleSlot.release();
            setTimeout(() => setFinale(null), POPUP_TEARDOWN_MS);
          }}
        />
      )}
      {pigFriendsLaunch && (
        <PigFriendsLaunchModal
          visible={pigFriendsSlot.visible}
          isMember={pigFriendsMember}
          onDismiss={() => {
            if (pigFriendsLaunchUid) {
              AsyncStorage.setItem(
                `pig_friends_launch_v1_seen:${pigFriendsLaunchUid}`,
                "1",
              ).catch(() => {});
            }
            pigFriendsSlot.release();
            setTimeout(() => setPigFriendsLaunch(false), POPUP_TEARDOWN_MS);
          }}
          onAction={() => {
            if (pigFriendsLaunchUid) {
              AsyncStorage.setItem(
                `pig_friends_launch_v1_seen:${pigFriendsLaunchUid}`,
                "1",
              ).catch(() => {});
            }
            pigFriendsSlot.release();
            setTimeout(() => setPigFriendsLaunch(false), POPUP_TEARDOWN_MS);
            setTimeout(async () => {
              if (pigFriendsMember) {
                router.replace("/pen");
                return;
              }
              const result = await presentPaywall(OFFERING_IDS.slopClub);
              if (result.ok) router.replace("/pen");
            }, POPUP_HANDOFF_GAP_MS);
          }}
        />
      )}
      {rituals && (
        <WhileAwayModal
          visible={ritualsSlot.visible}
          events={rituals}
          onNavigate={(route) => dismissWhileAway(route)}
          onDismiss={() => dismissWhileAway()}
        />
      )}
      {achievements.length > 0 && (
        <AchievementDigestModal
          visible={achievementsSlot.visible}
          achievements={achievements}
          onDismiss={() => {
            achievementsSlot.release();
            setTimeout(() => setAchievements([]), POPUP_TEARDOWN_MS);
          }}
        />
      )}
      {/* Great Hunger intro — the tale, told at login on the main page.
			    Queue-slotted at pri 27 (just above the season-end recap) so on
			    flip day the chain is recap → intro, never both at once. */}
      {hungerIntro && (
        <GreatHungerIntroModal
          visible={hungerIntroSlot.visible}
          // The login tale plays over the Barn and only closes, so its button
          // names where the player already is (the Season replay says "Back to
          // the season").
          ctaLabel="Back to the Barn"
          onDone={() => {
            hungerIntroSlot.release();
            if (hungerIntroUid) {
              AsyncStorage.setItem(
                `s2_intro_seen:${hungerIntroUid}`,
                "1",
              ).catch(() => {});
            }
            setTimeout(() => setHungerIntro(false), POPUP_TEARDOWN_MS);
          }}
        />
      )}
      {/* The two deep-link decisions. Direct-tap dialogs (visible tracks open),
			    held against the queue by the latch above; their outcomes land in
			    the toast host below rather than in a second dialog. */}
      <ConfirmDialog
        open={!!pendingReferralCode}
        title="Apply your friend's code?"
        body={`Add ${pendingReferralCode ?? ""} to your account?`}
        confirmLabel="Apply"
        confirmHint="Credits your friend with bringing you in and lands 50 snouts in your bank. A code can only be applied once."
        cancelHint="Leaves your account as it is. The code stays unused."
        onCancel={() => setPendingReferralCode(null)}
        onConfirm={async () => {
          const code = pendingReferralCode;
          if (!code) return;
          setPendingReferralCode(null);
          const result = await redeemReferralCode(code);
          if (result?.ok) {
            showAppToast({
              type: "success",
              title: "Code applied",
              text: result.inviter_username
                ? `${result.inviter_username} brought you in. +50 snouts.`
                : "+50 snouts landed.",
            });
          } else {
            showAppToast({
              type: "fail",
              title: "Couldn't apply",
              text: referralErrorMessage(result?.reason),
            });
          }
        }}
      />
      <ConfirmDialog
        open={!!pendingRedemptionCode}
        title="Redeem your Golden Ticket?"
        body="You scanned a code before signing in. Claim it now?"
        confirmLabel="Redeem"
        cancelLabel="Later"
        confirmHint="Opens Redeem a Code with this ticket filled in and claims its gift."
        cancelHint="Keeps the code for later. It stays saved until you redeem it."
        onCancel={() => setPendingRedemptionCode(null)}
        onConfirm={() => {
          const code = pendingRedemptionCode;
          if (!code) return;
          setPendingRedemptionCode(null);
          // Never push the Stack under a still-dismissing native Modal — wait
          // the same handoff gap the queue's own CTAs wait (#50152).
          setTimeout(
            () => router.push({ pathname: "/scan-code", params: { code } }),
            POPUP_HANDOFF_GAP_MS,
          );
        }}
      />
      {/* Ritual bubble — global, rises bottom → header on a landed
			    blessing / curse. Mounted BEFORE the toast host so a refusal
			    toast paints above a bubble. */}
      <RitualBubbleHost />
      {/* Purchase toast — global, slides down from the top on
			    shop buys + Slop Club join. Stays mounted; quiet until
			    showPurchaseToast() is called from anywhere. */}
      <PurchaseToastHost />
    </ThemeProvider>
  );
}

// The PopupQueue provider must sit ABOVE everything that pops a modal — both the
// root launch modals here AND the Barn-tab modals inside the Stack — so they all
// share one arbiter and show strictly one at a time.
function RootLayoutWithQueue() {
  return (
    <PopupQueueProvider>
      <FeatureFlagsProvider>
        <MultiplayerProvider>
          <RootLayoutInner />
        </MultiplayerProvider>
      </FeatureFlagsProvider>
    </PopupQueueProvider>
  );
}

// Wrap the root in Sentry's error boundary when DSN is configured.
// Otherwise just export RootLayoutWithQueue directly.
const RootLayout = SENTRY_DSN
  ? Sentry.wrap(RootLayoutWithQueue)
  : RootLayoutWithQueue;
export default RootLayout;
