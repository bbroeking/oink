import { Tabs } from "expo-router";
import React, { useState, useEffect, useCallback, useRef } from "react";
import { View, AppState, StyleSheet } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Session } from "@supabase/supabase-js";
import { supabase } from "../../utils/supabase";
import { rpc } from "@/utils/rpc";
import { subscribeBountyReadyInvalidation } from "@/utils/bounties";
import SupaAuth from "@/components/SupaAuth";
import UsernameSetup from "@/components/UsernameSetup";
import { Onboarding } from "@/components/Onboarding";
import { getStorybookSeenServer, needsStorybook } from "@/utils/onboarding";
import { ReferralCodeEntry } from "@/components/ReferralCodeEntry";
import { HangingSignsTabBar } from "@/components/ui/HangingSignsTabBar";
import { WaitingRosie } from "@/components/ui/WaitingRosie";
import { Button } from "@/components/ui/Button";
import { T } from "@/components/ui/Text";
import { ActiveEffectsProvider } from "@/hooks/ActiveEffectsProvider";
import { SPACE, UI_COLORS } from "@/constants/theme";
import { initIAP } from "@/utils/iap";
import { usePopupHold } from "@/components/ui/PopupQueue";
import {
	USERNAME_BACKOFF_MS,
	retryDelayMs,
	resolveUsernameFetch,
} from "@/utils/bootRetry";

export default function TabLayout() {
	const [session, setSession] = useState<Session | null>(null);
	const [username, setUsername] = useState<string | null | undefined>(undefined);
	const [needsOnboarding, setNeedsOnboarding] = useState<boolean | null>(null);
	// Referral code-entry step. Sits between UsernameSetup (where
	// the user picks a display name) and the storybook Onboarding,
	// per the spec's "immediately after username + display-name are
	// chosen, before the Barn is shown" placement.
	const [needsReferralStep, setNeedsReferralStep] = useState<boolean | null>(
		null
	);

	// Block ALL launch popups (root _layout mounts them above this whole
	// Stack) while any pre-shell gate screen is up: signed out, the
	// "saddling up" profile fetch, username setup, onboarding, or the
	// referral step. Wants queue behind the hold and present once the
	// player actually lands in the app shell. Without this a reinstall
	// (AsyncStorage wipe re-arms onboarding while a seasoned account's
	// schism/finale/achievements all want at boot) stacked native modals
	// on top of the onboarding storybook — "stuck on Hi, I'm Rosie!".
	usePopupHold(
		!session ||
			username === undefined ||
			!username ||
			needsOnboarding !== false ||
			needsReferralStep !== false
	);

	useEffect(() => {
		let cancelled = false;
		supabase.auth.getSession().then(({ data: { session } }) => {
			if (cancelled) return;
			setSession(session);
			if (session) void initIAP(session.user.id);
		});

		const {
			data: { subscription },
		} = supabase.auth.onAuthStateChange((_event, session) => {
			setSession(session);
			if (!session) setUsername(undefined);
			if (session) void initIAP(session.user.id);
		});
		return () => {
			cancelled = true;
			subscription.unsubscribe();
		};
	}, []);

	// The "saddling up" gate spins while username === undefined. An offline
	// boot used to hang that spinner forever (the profile fetch threw, nothing
	// caught it). Retry with a modest backoff, and once it's exhausted flip
	// usernameError so the gate offers a manual retry instead (spec 03 / issue
	// #5). CRITICAL: a failed fetch must NEVER setUsername(null) — that would
	// route a named pig to UsernameSetup. resolveUsernameFetch keeps the
	// undefined-on-error / null-only-on-success invariant.
	const [usernameError, setUsernameError] = useState(false);
	const usernameAttemptRef = useRef(0);
	const usernameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const refetchUsernameRef = useRef<() => void>(() => {});

	const clearUsernameRetry = useCallback(() => {
		if (usernameTimerRef.current != null) {
			clearTimeout(usernameTimerRef.current);
			usernameTimerRef.current = null;
		}
	}, []);

	const usernameReqGenRef = useRef(0);
	const sessionUserIdRef = useRef<string | null>(session?.user.id ?? null);
	sessionUserIdRef.current = session?.user.id ?? null;

	const refetchUsername = useCallback(async () => {
		const uid = session?.user.id;
		if (!uid) return;
		const reqGen = ++usernameReqGenRef.current;
		setUsernameError(false);
		try {
			const { data, error } = await supabase
				.from("profiles")
				.select("username")
				.eq("id", uid)
				.single();
			if (usernameReqGenRef.current !== reqGen || sessionUserIdRef.current !== uid) return;
			const resolved = resolveUsernameFetch({ data, error });
			if (resolved === undefined) {
				// Fetch failed — fall through to the retry path; never treat this
				// as "no username".
				throw error ?? new Error("username fetch failed");
			}
			usernameAttemptRef.current = 0;
			clearUsernameRetry();
			setUsername(resolved);
		} catch {
			if (usernameReqGenRef.current !== reqGen || sessionUserIdRef.current !== uid) return;
			const delay = retryDelayMs(usernameAttemptRef.current, USERNAME_BACKOFF_MS);
			if (delay == null) {
				setUsernameError(true);
				return;
			}
			usernameAttemptRef.current += 1;
			clearUsernameRetry();
			usernameTimerRef.current = setTimeout(() => {
				usernameTimerRef.current = null;
				refetchUsernameRef.current();
			}, delay);
		}
	}, [session, clearUsernameRetry]);
	refetchUsernameRef.current = refetchUsername;

	// Manual retry from the gate affordance — reset the backoff so the button
	// gets a full fresh round of attempts, not a single already-exhausted try.
	const retryUsername = useCallback(() => {
		usernameAttemptRef.current = 0;
		refetchUsername();
	}, [refetchUsername]);

	useEffect(() => {
		refetchUsername();
		return () => {
			clearUsernameRetry();
		};
	}, [refetchUsername, clearUsernameRetry]);

	// Storybook gate: local flag OR the server mirror satisfies it. A reinstall
	// wipes the local `seen_onboarding` flag, so a veteran with a real account
	// used to replay the whole storybook (issue #11) — consult the server-side
	// mirror when the local flag is absent. Keyed on session because the server
	// read needs an authenticated caller: on a signed-out or still-resolving
	// boot we can't ask, so we re-run once the session lands. Fail-soft: an
	// unknown server read leaves the storybook armed (correct for a true fresh
	// install); a current veteran's local flag short-circuits before any read,
	// so nobody gets re-storybooked at rollout and offline boots are unaffected.
	useEffect(() => {
		let cancelled = false;
		(async () => {
			const localSeen = (await AsyncStorage.getItem("seen_onboarding")) === "1";
			const serverSeen =
				localSeen || !session ? false : await getStorybookSeenServer();
			if (cancelled) return;
			setNeedsOnboarding(
				needsStorybook({ localSeen, serverSeen, hasSession: !!session })
			);
		})();
		// Referral code-entry is bypassed for now — never force the step, so
		// every user skips straight past it. (Re-enable by restoring:
		//   hasSeenReferralStep().then((seen) => setNeedsReferralStep(!seen));
		// and re-importing hasSeenReferralStep.)
		setNeedsReferralStep(false);
		return () => {
			cancelled = true;
		};
	}, [session]);

	// Bounty-ready badge on the Season tab. Refreshes on shell mount, foreground
	// resume, explicit claim/reroll invalidations, and a foreground-only 5-minute
	// fallback for remote completions (e.g. a friend fulfilling your trade).
	// Never polls while backgrounded or while behind pre-shell onboarding gates.
	const shellReady =
		!!session &&
		!!username &&
		needsOnboarding === false &&
		needsReferralStep === false;
	const [bountyReady, setBountyReady] = useState(0);
	useEffect(() => {
		if (!shellReady) return;
		let cancelled = false;
		let timer: ReturnType<typeof setInterval> | null = null;
		const BOUNTY_POLL_MS = 5 * 60_000;

		const fetchCount = async () => {
			const data = await rpc<number>("bounty_ready_count");
			if (cancelled) return;
			setBountyReady(typeof data === "number" ? data : 0);
		};
		const startPolling = () => {
			if (!timer) timer = setInterval(() => void fetchCount(), BOUNTY_POLL_MS);
		};
		const stopPolling = () => {
			if (timer) {
				clearInterval(timer);
				timer = null;
			}
		};

		if (AppState.currentState === "active") {
			void fetchCount();
			startPolling();
		}
		const sub = AppState.addEventListener("change", (state) => {
			if (state === "active") {
				void fetchCount();
				startPolling();
			} else {
				stopPolling();
			}
		});
		const unsubInvalidate = subscribeBountyReadyInvalidation(() => {
			if (AppState.currentState === "active") void fetchCount();
		});
		return () => {
			cancelled = true;
			sub.remove();
			unsubInvalidate();
			stopPolling();
		};
	}, [shellReady]);

	if (!session) {
		return (
			<View style={{ flex: 1 }}>
				<SupaAuth />
			</View>
		);
	}

	if (username === undefined) {
		// Profile lookup in flight — show Rosie on a cream backdrop
		// so the loading beat reads as a continuation of the splash
		// (was a bare black screen, which felt like a crash). If the
		// fetch keeps failing (offline boot), swap the endless spinner
		// for a retry button so the gate can't hang forever. The popup
		// hold stays engaged the whole time (username is still
		// undefined) so no launch modal leaks over this screen.
		return (
			<View style={styles.gate}>
				<WaitingRosie size={GATE_ROSIE} active={!usernameError} />
				{usernameError ? (
					<>
						<T role="kicker" tone="accent">★ the barn's being shy ★</T>
						<T role="hand" tone="secondary" align="center" style={styles.gateSub}>
							Couldn't reach the farm. Give it another nudge.
						</T>
						<Button variant="primary" onPress={retryUsername}>
							Try again
						</Button>
					</>
				) : (
					<T
						role="kicker"
						tone="accent"
						accessibilityRole="progressbar"
						accessibilityLabel="saddling up"
						accessibilityState={{ busy: true }}
					>
						★ saddling up ★
					</T>
				)}
			</View>
		);
	}

	if (!username) {
		return <UsernameSetup userId={session.user.id} onSaved={refetchUsername} />;
	}

	if (needsReferralStep) {
		return (
			<ReferralCodeEntry onDone={() => setNeedsReferralStep(false)} />
		);
	}

	if (needsOnboarding) {
		return <Onboarding onDone={() => setNeedsOnboarding(false)} />;
	}

	return (
		// One shared active-effects instance for the whole tab subtree, so a
		// cleanse on the Barn/Inbox updates the overlay, chips, sheet, and inbox
		// in lockstep (see ActiveEffectsProvider).
		<ActiveEffectsProvider>
			<Tabs
				// Custom tabBar — the swinging hanging-signs treatment
				// from the design's bar-options.jsx (Option B). Replaces
				// the default flat label+icon strip; the bar owns its
				// own height, the wood-rail gradient, the per-tab signs
				// with their sway loops, and the swing-in tap animation.
				tabBar={(props) => (
					<HangingSignsTabBar {...props} badges={{ season: bountyReady }} />
				)}
				screenOptions={{ headerShown: false }}
			>
				<Tabs.Screen name="index"   options={{ title: "Barn" }} />
				<Tabs.Screen name="friends" options={{ title: "Friends" }} />
				<Tabs.Screen name="season"  options={{ title: "Season" }} />
				<Tabs.Screen name="shop"    options={{ title: "Shop" }} />
				<Tabs.Screen name="account" options={{ title: "Me" }} />
			</Tabs>
		</ActiveEffectsProvider>
	);
}

// Rosie's waiting size on the gate — drawing geometry for the hero of a
// full-screen beat, not a spacing step, so it is named rather than inlined.
const GATE_ROSIE = 200;

const styles = StyleSheet.create({
	gate: {
		flex: 1,
		backgroundColor: UI_COLORS.surfaceMuted,
		alignItems: "center",
		justifyContent: "center",
		gap: SPACE.card,
		paddingHorizontal: SPACE.xxl,
	},
	gateSub: {
		marginBottom: SPACE.xs,
	},
});
