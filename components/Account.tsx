// The Me tab — identity, prestige, membership, referrals, settings.
//
// Simplified 2026-09-20 (design round "Me, simplified", direction A — the
// passport): one identity card, then every big surface is a door. Wallow rank,
// Achievements and Prestige gear are rows under "Your story"; the referral code
// rides its row with Share on it and the ladder lives on Referral Rewards; the
// redeem box and Settings are sheets behind their rows; a member's Slop Club
// is a row and a non-member's is one band with the gold CTA. What left the
// page (the Wallow deltas, the referral ladder + pending list, the membership
// "also included" row) already had a home elsewhere.
//
// Wave-3 conformance pass (2026-09-11, section E). The screen is unchanged; it
// is spoken in the design system instead of hand-drawn:
//   · the crown is `PageHeader variant="tab"`, and the tab sign, page title and
//     kicker finally name one thing — "Me", "★ your scrapbook" [E20]
//   · every literal folded onto TYPE / SPACE / RADII / BORDER / ART_SIZE — the
//     already-tokenized `wallowWallStyles` block was the in-file template [E3]
//   · the purchase surface's fine print and legal links are `BodySm tone="secondary"`
//     + `Button variant="link"` at the 44pt floor; no opacity-derived text [E4]
//   · sign-out asks first, like the delete row one line below it [E6]
//   · one loading beat for six reads, and a failed profile is an error + retry [E7]
//   · every pressable is a Button / Chip / NavRow / Sticker onPress, so the label
//     and the 44pt frame come from the primitive, not from memory [E9]
//   · the redeem field is a `TextField` (it owns `placeholderTextColor`) [E10]
//   · the identity handle is "your friend code", the invite string is "your
//     referral code" — two nouns for two objects [E11]
//   · the three hand-rolled modal shells are `AdaptiveModalScaffold` (rename,
//     whisper) and `Sheet` (the long story) [E12]
//   · settings rows and the two nav rows are one `NavRow` geometry, grouped [E18, E25]
//
// Polish pass (2026-10-04, docs/design/polish-2026-10-04/findings-me.md): the
// passport draws the pig wearing her hat (it drew the hat alone), membership is
// printed on the card rather than a pressable-looking capsule, the stats share
// one numeral line, the rank is said once on its row, the rank sheet states one
// clock, closing anything Settings opened goes back to Settings, and the long
// story's rules draw at last (iOS never drew their one-side-coloured dashes).
import { useCallback, useEffect, useState } from "react";
import {
	ScrollView,
	StyleSheet,
	View,
	Image,
	Linking,
	type ImageSourcePropType,
} from "react-native";
// React Native's own SafeAreaView is deprecated in 0.86; the context one pads
// the same four edges by default. (2026-10-04)
import { SafeAreaView } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Clipboard from "expo-clipboard";
import { useFocusEffect } from "expo-router/react-navigation";
import { router, useLocalSearchParams, type Href } from "expo-router";
import { Session } from "@supabase/supabase-js";
import { supabase } from "../utils/supabase";
import { rpc } from "@/utils/rpc";
import { lifetimeTickles } from "@/utils/tickles";
import { formatDurationCompact } from "@/utils/duration";
import type { SeasonState } from "@/utils/seasonPass";
import { submitFeedback, type FeedbackKind } from "@/utils/feedback";
import { stampFeedbackEverSent } from "@/utils/feedbackNudge";
import { ReleaseNotesModal } from "./ReleaseNotesModal";
import { BlockedUsersSheet } from "./BlockedUsersSheet";
import { ReferralShareButton } from "./ReferralShareButton";
import {
	AdaptiveModalScaffold,
	Body,
	BodySm,
	Button,
	CardTitle,
	Chip,
	ConfirmDialog,
	DashedRule,
	DialogButtonRow,
	Divider,
	EmptyState,
	Glyph,
	Hand,
	HandLink,
	Icon,
	KickerPill,
	ListRow,
	LoadingBeat,
	NavRow,
	PageHeader,
	PigAvatar,
	PigPortrait,
	PrestigeAvatar,
	ProfileIdentity,
	ProgressTrack,
	Ribbon,
	SectionHeader,
	Sheet,
	Stat,
	showToast,
	Sticker,
	T,
	Tag,
	Tape,
	TextField,
	useUnmanagedModalHold,
	wallowAuraArt,
	} from "@/components/ui";
import type { TitleLabel } from "@/constants/title_types";
import Constants from "expo-constants";
import {
	ART_SIZE,
	AVATAR_SIZE,
	BORDER,
	CHROME_TYPE_CAP,
	MOTION,
	PAGE_PAD,
	RADII,
	SPACE,
	TAB_SAFE,
	TAP_MIN,
	TILT,
	UI_COLORS,
} from "@/constants/theme";
import {
	IAP_ENABLED,
	initIAP,
	isPro,
	presentPaywall,
	OFFERING_IDS,
	presentCustomerCenter,
	restorePurchases,
	onCustomerInfoUpdate,
} from "../utils/iap";
import {
	myReferralSummary,
	redeemReferralCode,
	referralErrorMessage,
	rewardNameForMilestone,
	PENDING_REFERRAL_CODE_KEY,
	REFERRAL_CODE_PATTERN,
	type ReferralSummary,
} from "@/utils/referrals";
import { clearPushToken } from "@/utils/pushNotifications";
import { isUsernameAllowed } from "@/constants/bannedWords";
import { showHabitatIntro } from "@/utils/habitatIntro";
import {
	WALLOW_CLOCK_CAP_NOTE,
	WALLOW_CLOCK_CAP_RANK,
	WALLOW_REGALIA_COUNT,
	refreshWallowTuning,
	wallowCycleXp,
	wallowNextPrizeLabel,
	wallowRankLabel,
	wallowRankPrize,
	wallowRegaliaFor,
	wallowRegaliaOwned,
	wallowRegenSeconds as rankRegenSeconds,
	wallowVisitCooldownHours,
	type WallowRankPrize,
	type WallowRegaliaPiece,
} from "@/utils/wallow";
import { equipCosmetic } from "@/utils/cosmetics";
import { columnForCategory } from "@/constants/slots";
import { HAT_IMAGES, HAT_THUMBNAILS_256 } from "@/constants/hats";
import { MOTE_IMAGE } from "@/constants/motes";

// Aggregate counts from me_lifetime_stats() — the social tallies the "long
// story" sheet lists beneath the scalar lifetime figures.
type LifetimeAgg = {
	barn_visits_made: number;
	barn_visits_hosted: number;
	truffles_buried: number;
	friend_mound_digs: number;
	blessings_sent: number;
	curses_sent: number;
	trades_fulfilled: number;
};

// Drawing constants, not spacing steps — the geometry of things that are drawn
// rather than laid out. Named here the way `Chip`'s RIBBON_WIDTH and
// `PageHeader`'s PLAQUE_WIDTH are, so no raw number sits in a StyleSheet.
// (2026-09-11)
const RANK_PORTRAIT = 64; // the current rung's pig, ring and numeral badge
const PASSPORT_PORTRAIT_RANKED = 76; // the passport's pig inside her aura ring
const STEP_DROP = 28; // the rail between two rungs
const PRIZE_ART = 64; // the next rung's prize, in its own frame
const PIECE_ART = 48; // the regalia piece on the rung that granted it
const LATER_ART = 40; // a locked rung's dim decal
// How much of a prize frame its picture fills, and how much of THAT each mark
// takes when the prize is a pair (two truffles and a mote).
const PRIZE_ART_FRAC = 0.78;
const PRIZE_PAIR_FRAC = 0.56;
const SLOP_PAIR_W = 126; // the overlapping Rosie + companion portrait frame
const SLOP_PAIR_H = 100;
const PORTRAIT_SIZE = 82; // the companion portraits inside that frame
// The inline mark beside a button label (copy / check). `Button` grows it with
// the label under Dynamic Type (up to 2x), so it is stated at its rest size.
const LABEL_MARK = ART_SIZE.mark;
// __DEV__ only: the four shapes the rank sheet can take — unwallowed, the
// first chapter, the set complete, and long past it — so all four are
// checkable without a database. (the endless ladder, 2026-09-22)
const DEV_WALLOW_CYCLE = [0, 1, 6, 11] as const;

// The profile read is the screen's spine: five other fetches decorate it, so it
// alone decides whether the Me tab is waiting, broken, or ready. [E7]
type ProfileState = "loading" | "ready" | "error";

export function Account({ session }: { session: Session }) {
	const [username, setUsername] = useState<string | null>(null);
	const [discriminator, setDiscriminator] = useState<string | null>(null);
	// One gate for six independent reads — the tab shows one loading beat, not N
	// pop-ins, and a hard failure gets a retry instead of a permanently missing
	// card. [E7]
	const [profileState, setProfileState] = useState<ProfileState>("loading");
	const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);
	const [blockedUsersOpen, setBlockedUsersOpen] = useState(false);
	// Paid username rename — the "Change your name" settings row opens this dialog.
	// First rename is free; then 1,000, then 10,000 snouts (server-priced
	// off renames_used; the client mirrors it for the cost line).
	const [renameOpen, setRenameOpen] = useState(false);
	const [renameInput, setRenameInput] = useState("");
	const [renameBusy, setRenameBusy] = useState(false);
	const [renameError, setRenameError] = useState<string | null>(null);
	// "Send an idea to the den" — a cozy whisper dialog. kind picker + a
	// multiline note; on success the body swaps to a one-beat confirmation
	// (feedbackSent) that auto-dismisses. feedbackError carries a refusal line.
	const [feedbackOpen, setFeedbackOpen] = useState(false);
	const [feedbackKind, setFeedbackKind] = useState<FeedbackKind>("idea");
	const [feedbackInput, setFeedbackInput] = useState("");
	const [feedbackBusy, setFeedbackBusy] = useState(false);
	const [feedbackError, setFeedbackError] = useState<string | null>(null);
	const [feedbackSent, setFeedbackSent] = useState(false);
	// Account-deletion confirm — required for App Store 5.1.1(v).
	// On confirm: delete_my_account RPC cascades through every public
	// table via ON DELETE CASCADE, then we sign out so the auth
	// listener routes back to SupaAuth.
	const [deleteOpen, setDeleteOpen] = useState(false);
	const [deleting, setDeleting] = useState(false);
	// Ending a session is an exit with no undo, so it asks first — the row one
	// line below it already did, and the screen shouldn't teach a promise it
	// breaks. [E6]
	const [signOutOpen, setSignOutOpen] = useState(false);
	const [copied, setCopied] = useState(false);
	// Code-based referral state (per docs/referrals.md). The
	// "Refer friends" card hydrates from my_referral_summary on focus
	// so the milestone progress bar advances live as friends cross
	// the engagement gate.
	const [referral, setReferral] = useState<ReferralSummary | null>(null);
	// "Have a code?" entry — the Me-page home for redeeming a friend's
	// referral code (the onboarding step was bypassed in build 89, which
	// left the flow with no UI at all). Hidden once this account has
	// redeemed (referred_by set) or after an in-session success.
	const [hasRedeemed, setHasRedeemed] = useState<boolean | null>(null);
	const [codeInput, setCodeInput] = useState("");
	const [codeBusy, setCodeBusy] = useState(false);
	const [codeError, setCodeError] = useState<string | null>(null);
	const [codeInviter, setCodeInviter] = useState<string | null>(null);
	// Pending-claim count for the Achievements row badge — achievements that
	// have been earned (auto-granted) but not yet acknowledged on the screen
	// (server: claimed && viewed_at IS NULL). Refreshed on focus.
	const [unclaimedAchv, setUnclaimedAchv] = useState(0);
	const [wallowCount, setWallowCount] = useState(0);
	// The lap-local XP and the pass length the rank sheet's "how to wallow"
	// band draws, off one season_state read. The pass is `total_tiers ×
	// xp_per_tier`, the one number a Wallow costs (utils/wallow owns the
	// arithmetic). (the endless ladder, 2026-09-22)
	const [seasonXp, setSeasonXp] = useState<number | null>(null);
	const [passXp, setPassXp] = useState<number | null>(null);
	// What the pig is wearing, per slot column — so an earned regalia piece can
	// say "wearing" or "wear it" without the Closet's whole catalog.
	const [activeSlotIds, setActiveSlotIds] = useState<Record<string, string | null>>({});
	const [wearBusy, setWearBusy] = useState<string | null>(null);
	// __DEV__ only: the rank the sheet PRETENDS to be at, cycling through the
	// four shapes the ladder can take (unwallowed, first chapter, the set
	// complete, long past it). null is the live rank.
	const [devWallowRank, setDevWallowRank] = useState<number | null>(null);
	const [, setWallowTuningVersion] = useState(0);
	useFocusEffect(
		useCallback(() => {
			refreshWallowTuning().then((changed) => {
				if (changed) setWallowTuningVersion((version) => version + 1);
			});
		}, []),
	);

	// A deep-linked code stashed before sign-in (PENDING_REFERRAL_CODE_KEY)
	// pre-fills the input — finally consuming the stranded stash.
	useFocusEffect(
		useCallback(() => {
			AsyncStorage.getItem(PENDING_REFERRAL_CODE_KEY)
				.then((c) => {
					if (c) setCodeInput((cur) => cur || c);
				})
				.catch(() => {});
		}, [])
	);

	useFocusEffect(
		useCallback(() => {
			rpc<number>("my_unclaimed_achievement_count").then((n) =>
				setUnclaimedAchv(n ?? 0)
			);
		}, [])
	);

	const handleApplyCode = async () => {
		const code = codeInput.trim().toUpperCase();
		if (codeBusy || !code) return;
		if (!REFERRAL_CODE_PATTERN.test(code)) {
			setCodeError("Codes look like PIGGY-1234. Check with your friend?");
			return;
		}
		setCodeBusy(true);
		setCodeError(null);
		const r = await redeemReferralCode(code);
		setCodeBusy(false);
		if (r?.ok) {
			setCodeInviter(r.inviter_username ?? "your friend");
			setHasRedeemed(true);
			setSnouts((s) => s + 50); // server pays +50 on redeem
			AsyncStorage.removeItem(PENDING_REFERRAL_CODE_KEY).catch(() => {});
			showToast({
				tone: "success",
				title: "Code applied!",
				text: `${r.inviter_username ?? "Your friend"} brought you in. +50 snouts.`,
			});
		} else {
			setCodeError(referralErrorMessage(r && "reason" in r ? r.reason : undefined));
		}
	};
	useFocusEffect(
		useCallback(() => {
			// Referral summary — drives the "Refer friends" card.
			// Cheap RPC; refetch on focus so milestone progress bumps
			// as soon as the user returns from sharing.
			myReferralSummary().then((r) => {
				if (r && "ok" in r && r.ok) setReferral(r);
			});
		}, [])
	);
	const [ticklesEarned, setTicklesEarned] = useState<number>(0);
	// All-time tickles across archived seasons (migration 20260737). Displayed
	// lifetime = this base + the live-season tickles_earned. 0 until the column
	// lands (feature-dark), so lifetime simply shows the live count pre-push.
	const [ticklesLifetimeBase, setTicklesLifetimeBase] = useState<number>(0);
	// Snouts balance — feeds the 3-column stats row inside the identity
	// card (LIFETIME TICKLES · SNOUTS · JOINED).
	const [snouts, setSnouts] = useState<number>(0);
	// How many times this account has renamed already — drives the rename
	// cost ladder (0 → free, 1 → 1,000, 2+ → 10,000 snouts).
	const [renamesUsed, setRenamesUsed] = useState<number>(0);
	const [activeHat, setActiveHat] = useState<string | null>(null);
	const [isVip, setIsVip] = useState<boolean>(false);
	const [vipUntil, setVipUntil] = useState<string | null>(null);
	const [busy, setBusy] = useState<boolean>(false);
	// Lifetime scalars for "the long story" dashboard — read straight off the
	// caller's own profiles row alongside the rest of the identity fetch.
	const [activeDays, setActiveDays] = useState<number>(0);
	const [warWins, setWarWins] = useState<number>(0);
	const [ticklesWasted, setTicklesWasted] = useState<number>(0);
	const [referralsCompleted, setReferralsCompleted] = useState<number>(0);
	// "The long story" — lifetime dashboard detail sheet. The card shows three
	// top-level lifetime figures always; the sheet opens the full ledger and
	// lazily pulls the aggregate counts (me_lifetime_stats) only on first open.
	const [longStoryOpen, setLongStoryOpen] = useState(false);
	// __DEV__ only: the storefront-missing shortcut that flips is_vip locally.
	// Never reachable in a production build (see handleUnlockPro).
	const [devUnlockOpen, setDevUnlockOpen] = useState(false);
	// The three sheets the simplified page opens from its rows: the Wallow rank
	// card, the redeem-a-code box, and Settings. (direction A, 2026-09-20)
	const [wallowOpen, setWallowOpen] = useState(false);
	const [redeemOpen, setRedeemOpen] = useState(false);
	const [settingsOpen, setSettingsOpen] = useState(false);
	// The Me tab's sheets/dialogs are all unmanaged native Modals (direct-tap,
	// outside the popup queue): the release notes, delete-account confirm, paid
	// rename, feedback whisper, and the long-story ledger. Hold the queue while any
	// is open so a foreground poll can't present a queued popup over it — the
	// #50152 wedge (issue #4). ReleaseNotesModal is also queue-slotted in the Barn;
	// this holds only for its Me-tab (plain-state) open.
	useUnmanagedModalHold(
		releaseNotesOpen ||
			blockedUsersOpen ||
			deleteOpen ||
			signOutOpen ||
			renameOpen ||
			feedbackOpen ||
			longStoryOpen ||
			devUnlockOpen ||
			wallowOpen ||
			redeemOpen ||
			settingsOpen
	);
	// A Settings row that opens another modal (a dialog, the blocked list, the
	// customer center, a route) dismisses the sheet FIRST and runs a beat later
	// — a second native modal presented in the same frame as the first one's
	// dismissal is the iOS wedge ActionSheet already sidesteps.
	const runAfterSheet = (close: () => void, action: () => void) => {
		close();
		setTimeout(action, MOTION.modalHandoff);
	};
	// …and the way back. Something Settings opened (the blocked list, a dialog
	// that was cancelled) hands the player back to Settings when it closes,
	// the beat after its own dismissal, rather than dropping them on the page
	// behind it. Only a finished job (renamed, signed out, deleted) ends on Me.
	const backToSettings = () => {
		setTimeout(() => setSettingsOpen(true), MOTION.modalHandoff);
	};
	const [lifetimeAgg, setLifetimeAgg] = useState<LifetimeAgg | null>(null);
	// The aggregate read's own state: a failed read is an error with a retry,
	// never a loading beat that waits forever. [E7]
	const [lifetimeAggState, setLifetimeAggState] = useState<"idle" | "loading" | "error">(
		"idle",
	);
	const loadLifetimeAgg = () => {
		setLifetimeAggState("loading");
		rpc<LifetimeAgg & { ok?: boolean }>("me_lifetime_stats").then((r) => {
			if (r?.ok) {
				setLifetimeAgg(r);
				setLifetimeAggState("idle");
			} else {
				setLifetimeAggState("error");
			}
		});
	};
	const openLongStory = () => {
		setLongStoryOpen(true);
		// Lazy: fetch the aggregate counts the first time the sheet opens (and
		// again on a later open if that read failed).
		if (lifetimeAgg || lifetimeAggState === "loading") return;
		loadLifetimeAgg();
	};
	// Show the user's currently equipped title alongside their code so
	// they can confirm at-a-glance that their title is wired up. Manage
	// (equip/unequip) lives in the Closet (Shop → Wardrobe view), which
	// renders TitlesSection inline; buying stays in the Titles tab.
	const [activeTitle, setActiveTitle] = useState<TitleLabel | null>(null);
	// The screen's spine read, memoized so both the focus effect and the error
	// state's retry run exactly the same thing. [E7]
	const loadProfile = useCallback(() => {
			// active_title joins through the FK on profiles.active_title_id.
			supabase
				.from("profiles")
				.select(
					"username, discriminator, tickles_earned, tickles_lifetime_base, counter, active_hat_id, active_glasses_id, active_neck_id, active_bow_id, active_held_id, is_vip, vip_until, referred_by, distinct_active_days, war_wins, tickles_wasted_total, referrals_completed, active_title:titles!profiles_active_title_id_fkey(name, placement)"
				)
				.eq("id", session.user.id)
				.single()
				.then(({ data, error }) => {
					type ProfileRow = {
						username?: string | null;
						discriminator?: string | null;
						tickles_earned?: number;
						tickles_lifetime_base?: number;
						counter?: number;
						renames_used?: number;
						active_hat_id?: string | null;
						active_glasses_id?: string | null;
						active_neck_id?: string | null;
						active_bow_id?: string | null;
						active_held_id?: string | null;
						is_vip?: boolean;
						vip_until?: string | null;
						referred_by?: string | null;
						distinct_active_days?: number;
						war_wins?: number;
						tickles_wasted_total?: number;
						referrals_completed?: number;
						active_title?: TitleLabel | TitleLabel[] | null;
					};
					// `titles.placement` is plain `text` in Postgres; ProfileRow
					// narrows it to the TitlePlacement union the renderer switches
					// on. That narrowing is all this assertion does — every other
					// field comes straight from the generated row type.
					const row: ProfileRow | null = error
						? null
						: (data as ProfileRow | null);
					// A null row is UNKNOWN, not empty: the read failed, so the
					// screen says so and offers the read again. [E7]
					if (!row) {
						setProfileState("error");
						return;
					}
					setUsername(row.username ?? null);
					setDiscriminator(row.discriminator ?? null);
					setTicklesEarned(row.tickles_earned ?? 0);
					setTicklesLifetimeBase(row.tickles_lifetime_base ?? 0);
					setSnouts(row.counter ?? 0);
					setActiveHat(row.active_hat_id ?? null);
					setActiveSlotIds({
						active_hat_id: row.active_hat_id ?? null,
						active_glasses_id: row.active_glasses_id ?? null,
						active_neck_id: row.active_neck_id ?? null,
						active_bow_id: row.active_bow_id ?? null,
						active_held_id: row.active_held_id ?? null,
					});
					setIsVip(row.is_vip ?? false);
					setVipUntil(row.vip_until ?? null);
					setActiveDays(row.distinct_active_days ?? 0);
					setWarWins(row.war_wins ?? 0);
					setTicklesWasted(row.tickles_wasted_total ?? 0);
					setReferralsCompleted(row.referrals_completed ?? 0);
					setHasRedeemed(!!row.referred_by);
					const t = Array.isArray(row.active_title)
						? row.active_title[0]
						: row.active_title;
					setActiveTitle(t ?? null);
					setProfileState("ready");
				},
				// A rejected read is the same unknown as a null row. [E7]
				() => setProfileState("error"),
			);
			// renames_used shipped with the rename migration (it IS in the live
			// schema — see utils/database.types.ts). Still fetched separately so a
			// per-column failure can't 400 the main profile select and zero out the
			// whole page. Fails soft to 0.
			supabase
				.from("profiles")
				.select("renames_used")
				.eq("id", session.user.id)
				.single()
				.then(({ data, error }) => {
					if (!error) {
						setRenamesUsed(data?.renames_used ?? 0);
					}
				});
			// Isolated fail-soft reads. profiles.wallow_count is live, but the
			// Wallow RPCs around it are still dark, so a missing function must not
			// break Account — keep each read on its own request.
			supabase
				.from("profiles")
				.select("wallow_count")
				.eq("id", session.user.id)
				.single()
				.then(({ data, error }) => {
					if (!error) setWallowCount(data?.wallow_count ?? 0);
				});
	}, [session.user.id]);
	useFocusEffect(loadProfile);

	useEffect(() => {
		setSeasonXp(null);
		setPassXp(null);
	}, [session.user.id]);

	// Fetch season_state lazily only when the Wallow Rank sheet opens instead
	// of on every Account tab focus (seasonXp/passXp are used solely inside it).
	useEffect(() => {
		if (!wallowOpen) return;
		let cancelled = false;
		rpc<SeasonState>("season_state").then((state) => {
			if (cancelled) return;
			if (typeof state?.xp === "number") setSeasonXp(state.xp);
			const season = state?.season;
			if (season) {
				setPassXp(wallowCycleXp(season.total_tiers, season.xp_per_tier));
			}
		});
		return () => {
			cancelled = true;
		};
	}, [wallowOpen, session.user.id]);

	const retryProfile = () => {
		setProfileState("loading");
		loadProfile();
	};

	const handle = username
		? discriminator
			? `${username}#${discriminator}`
			: username
		: null;

	// Whether to show the "Got a friend's referral code?" apply box. Mirrors the
	// FULL server eligibility gate in redeem_referral_code, not just the
	// already-redeemed check — otherwise an old/active account (e.g. the
	// founder) whose referred_by is null still sees a box that can only ever
	// fail with too_old / too_active. Server rules:
	//   • referred_by IS NULL            → hasRedeemed === false
	//   • account < 24h old              → too_old otherwise
	//   • tickles_earned < 5             → too_active otherwise
	// hasRedeemed === null means the profile fetch hasn't resolved yet — hide
	// (no flash for redeemed/ineligible users); the in-session redeem success
	// flips hasRedeemed → true, which also hides it.
	const accountCreatedMs = Date.parse(session.user.created_at ?? "");
	const accountUnder24h =
		Number.isFinite(accountCreatedMs) &&
		Date.now() - accountCreatedMs < 24 * 60 * 60 * 1000;
	const canRedeemCode =
		hasRedeemed === false && accountUnder24h && ticklesEarned < 5;
	const referralGrantUntil = referral?.slop_club_grant_until
		? new Date(referral.slop_club_grant_until)
		: null;
	const hasActiveReferralGrant =
		referralGrantUntil != null && referralGrantUntil.getTime() > Date.now();
	const hasActiveSubscription =
		vipUntil != null && new Date(vipUntil).getTime() > Date.now();
	const hasReferralOnlySlopClub =
		isVip && hasActiveReferralGrant && !hasActiveSubscription;
	const referralGrantDateLabel = hasActiveReferralGrant
		? referralGrantUntil.toLocaleDateString(undefined, {
				month: "short",
				day: "numeric",
			})
		: null;

	// Short "Jun 2026"-style join date for the identity card's JOINED stat.
	// Falls back to a dash if created_at didn't parse.
	const joinedLabel = Number.isFinite(accountCreatedMs)
		? new Date(accountCreatedMs).toLocaleDateString(undefined, {
				month: "short",
				year: "numeric",
			})
		: "–";

	// Cost of the NEXT rename, mirroring the server ladder in
	// rename_username: first free, second 1,000, third+ 10,000 snouts.
	const renameCost = renamesUsed === 0 ? 0 : renamesUsed === 1 ? 1000 : 10000;
	const renameCostCopy =
		renameCost === 0 ? "First rename is free." : `${renameCost.toLocaleString()} snouts.`;
	const visibleWallowCount =
		__DEV__ && devWallowRank !== null ? devWallowRank : wallowCount;
	// The row shows the real rank; the dev preview only reaches the sheet.
	const wallowRank = Math.max(0, Math.floor(wallowCount));
	// "PIGGY-1234 · 1/3 · Messenger Hat" — the code, the next rung, its reward,
	// on one line at 390pt. Once the ladder is capped it says so.
	const referralRowSub = referral?.code
		? referral.next_milestone_at == null
			? `${referral.code} · every reward earned`
			: `${referral.code} · ${referral.referrals_completed}/${referral.next_milestone_at} · ${rewardNameForMilestone(referral.next_milestone_at).replace(/^the /, "")}`
		: undefined;

	const lifetimeTickleCount = lifetimeTickles(ticklesLifetimeBase, ticklesEarned);
	// Untouched, the sheet shows the live rank; the first press jumps to the
	// first previewed rank that is not W0, then cycles.
	const nextDevWallowRank =
		devWallowRank === null
			? DEV_WALLOW_CYCLE[1]
			: DEV_WALLOW_CYCLE[
					(DEV_WALLOW_CYCLE.indexOf(
						devWallowRank as (typeof DEV_WALLOW_CYCLE)[number],
					) +
						1) %
						DEV_WALLOW_CYCLE.length
				];

	// Wearing a rank's regalia from the sheet. The RPC is the Closet's — one
	// equip rule, one server write (utils/cosmetics) — and the local slot map
	// takes the server's own column patch so the chip flips with it. Tapping
	// the piece you are already wearing takes it off, as a Closet tile does.
	const wearRegalia = async (piece: WallowRegaliaPiece) => {
		if (wearBusy) return;
		const column = columnForCategory(piece.slot);
		const worn = activeSlotIds[column] === piece.hatId;
		setWearBusy(piece.hatId);
		try {
			const patch = await equipCosmetic(worn ? null : piece.hatId, piece.slot);
			setActiveSlotIds((current) => ({ ...current, ...patch }));
			if (patch.active_hat_id !== undefined) setActiveHat(patch.active_hat_id);
		} catch {
			showToast({
				tone: "fail",
				title: "Couldn't change that",
				text: "Give it another tap in a moment.",
			});
		} finally {
			setWearBusy(null);
		}
	};

	const openRename = () => {
		setRenameInput(username ?? "");
		setRenameError(null);
		setRenameOpen(true);
	};

	const handleRename = async () => {
		if (renameBusy) return;
		const next = renameInput.trim();
		if (next.length < 3 || next.length > 24) {
			setRenameError("Names are 3–24 characters.");
			return;
		}
		if (next === username) {
			setRenameError("That's already your name.");
			return;
		}
		// Client-side moderation pre-check saves a round trip; the DB
		// trigger is authoritative (same pattern as UsernameSetup).
		const allowed = isUsernameAllowed(next);
		if (!allowed.ok) {
			setRenameError("That name won't fly in the barn. Pick a different one.");
			return;
		}
		setRenameBusy(true);
		setRenameError(null);
		const r = await rpc<
			| { ok: true; remaining: number; cost: number; next_cost: number }
			| { ok: false; reason: string; cost?: number }
		>("rename_username", { p_name: next });
		setRenameBusy(false);
		if (r?.ok) {
			setUsername(next);
			setSnouts(r.remaining);
			setRenamesUsed((n) => n + 1);
			setRenameOpen(false);
			showToast({
				tone: "success",
				title: "New name!",
				text: `You're ${next} now.`,
			});
			return;
		}
		const reason = r && "reason" in r ? r.reason : undefined;
		setRenameError(
			reason === "name_taken"
				? "That name is taken. Try another."
				: reason === "not_allowed"
					? "That name won't fly in the barn. Pick a different one."
					: reason === "not_enough_snouts"
						? "Not enough snouts for this rename."
						: reason === "bad_name"
							? "Names are 3–24 characters."
							: "Couldn't rename. Try again."
		);
	};

	// "Send an idea to the den" — opens the whisper dialog fresh each time.
	const openFeedback = () => {
		setFeedbackKind("idea");
		setFeedbackInput("");
		setFeedbackError(null);
		setFeedbackSent(false);
		setFeedbackOpen(true);
	};

	// Deep-link auto-open for explicit links into the whisper dialog. Clear the
	// param immediately so a back-nav / re-focus cannot re-trigger it.
	const { feedback: feedbackParam } = useLocalSearchParams<{ feedback?: string }>();
	useFocusEffect(
		useCallback(() => {
			if (feedbackParam === "1") {
				openFeedback();
				router.setParams({ feedback: undefined });
			}
			// eslint-disable-next-line react-hooks/exhaustive-deps
		}, [feedbackParam])
	);

	const handleFeedback = async () => {
		if (feedbackBusy) return;
		const body = feedbackInput.trim();
		if (body.length < 3) {
			setFeedbackError("The whisper got lost. Try again?");
			return;
		}
		setFeedbackBusy(true);
		setFeedbackError(null);
		const r = await submitFeedback(feedbackKind, body);
		setFeedbackBusy(false);
		if (r.ok) {
			// Someone who whispers doesn't need the occasional feedback nudge —
			// stamp the local "ever sent" flag so the nudge backs off hard (60d).
			// Fail-soft: a missed stamp only means the nudge could still arm later.
			stampFeedbackEverSent(session.user.id);
			// Swap the body for the one-beat confirmation, then auto-dismiss.
			setFeedbackSent(true);
			setTimeout(() => setFeedbackOpen(false), 1500);
			return;
		}
		// 'resting' = the day's ears are full; anything else (including a
		// feature-dark miss when the migration is unpushed) is a lost whisper.
		setFeedbackError(
			r.reason === "resting"
				? "The den's ears are full for today. Come whisper tomorrow."
				: "The whisper got lost. Try again?"
		);
	};

	// Copies the player's FRIEND CODE (username#discriminator) to the clipboard
	// — the string a friend types into Friends → Add. Distinct from the referral
	// code below, and now named apart everywhere on this screen. [E11]
	const handleCopyCode = async () => {
		if (!handle) return;
		await Clipboard.setStringAsync(handle);
		setCopied(true);
		setTimeout(() => setCopied(false), 1800);
	};

	// Listen for entitlement changes from RC (e.g., webhook flips after sandbox
	// renewal). UI-optimistic only: the durable is_vip flip is the RevenueCat
	// webhook (supabase/functions/revenuecat-webhook) — dev_set_vip was revoked
	// from authenticated in the 20260537-39 lockdowns, so calling it here only
	// produced a permission-denied error log.
	useFocusEffect(
		useCallback(() => {
			const unsub = onCustomerInfoUpdate((info) => {
				const pro = !!info.entitlements.active["tickle_the_pig_pro"];
				if (pro && !isVip) setIsVip(true);
			});
			return unsub;
		}, [isVip])
	);

	const handleUnlockPro = async () => {
		if (busy) return;
		setBusy(true);
		// initIAP absorbs its own failures (logged in utils/iap) — it never rejects.
		await initIAP(session.user.id);
		// Plan selection (monthly/yearly) + purchase live entirely in
		// RevenueCat's hosted paywall. is_vip is flipped server-side by the
		// webhook on the purchase; we set it optimistically for instant UI.
		const result = await presentPaywall(OFFERING_IDS.slopClub);
		setBusy(false);
		if (result.ok) {
			setIsVip(true);
			showToast({
				tone: "success",
				title: "Welcome to the Slop Club!",
				text: "You're in. Manage anytime in Settings.",
			});
			return;
		}
		if (result.reason === "cancelled") return;
		if (result.reason === "no_offering") {
			// Dev-only: the "unlock for free" shortcut must never reach a real
			// user or an App Review pass (it reads as a broken/incomplete store).
			// In production, no_offering degrades to a plain "not available" note.
			if (__DEV__) {
				setDevUnlockOpen(true);
			} else {
				showToast({
					tone: "fail",
					title: "Slop Club",
					text: "The Slop Club isn't available right now. Please try again soon.",
				});
			}
			return;
		}
		showToast({
			tone: "fail",
			title: "Couldn't join the Slop Club",
			text: "Please try again.",
		});
	};

	const handleManage = async () => {
		await presentCustomerCenter();
	};

	const handleRestore = async () => {
		const result = await restorePurchases();
		if (result.ok) {
			const pro = await isPro();
			if (pro) {
				await rpc("dev_set_vip", { target: true });
				setIsVip(true);
				showToast({
					tone: "success",
					title: "Restored",
					text: "Your Slop Club membership is active.",
				});
			} else {
				showToast({
					tone: "fail",
					title: "Nothing to restore",
					text: "No active Slop Club subscription on this Apple ID.",
				});
			}
		} else {
			showToast({
				tone: "fail",
				title: "Restore failed",
				text: "Please try again.",
			});
		}
	};

	// Signs THIS device out, as the dialog says ("Signs this device out and
	// stops its notifications"). Supabase's default scope is global, which
	// revoked every device's session: signing out the SE signed the 17 Pro out
	// too (2026-10-04). The push token goes first, while still authenticated,
	// and only if the account's one token is still this device's (read here,
	// where the session lives; see clearPushToken).
	const handleSignOut = async () => {
		setSignOutOpen(false);
		const { data: pushRow, error: pushReadError } = await supabase
			.from("profiles")
			.select("expo_push_token")
			.eq("id", session.user.id)
			.maybeSingle();
		await clearPushToken(
			pushReadError || !pushRow ? undefined : pushRow.expo_push_token,
		);
		await supabase.auth.signOut({ scope: "local" });
	};

	return (
		<View style={styles.container}>
			<SafeAreaView style={styles.safe}>
				<ScrollView contentContainerStyle={styles.content}>
					<PageHeader
						variant="tab"
						kicker="your scrapbook"
						title="Me"
						style={styles.crown}
					/>

					{profileState === "loading" ? (
						<LoadingBeat label="turning to your page" />
					) : profileState === "error" ? (
						<EmptyState
							kind="error"
							title="Couldn't open your scrapbook"
							sub="The bog ate that one. Give it another nudge."
							action={
								<Button
									variant="ghost"
									size="sm"
									onPress={retryProfile}
									accessibilityLabel="Try loading your page again"
									accessibilityHint="Re-reads your profile from the farm"
								>
									Try again
								</Button>
							}
						/>
					) : (
						<>
							{/* Your friend code card — scrapbook page */}
							<View style={styles.codeWrap}>
								<Tape
									color="sun"
									rotate={-10}
									width={66}
									height={18}
									style={styles.codeTape}
								/>
								<Sticker
									color="rose"
									rotate={TILT.card}
									radius={RADII.xl}
									pad
									footer={
										<Button
											variant="ghost"
											size="sm"
											full
											icon={
												<Icon
													name={copied ? "check" : "copy"}
													size={LABEL_MARK}
													color={UI_COLORS.textPrimary}
													strokeWidth={2.2}
												/>
											}
											onPress={handleCopyCode}
											accessibilityLabel={
												copied
													? "Friend code copied"
													: "Copy my friend code"
											}
											accessibilityHint="Copies your friend code so a friend can add you"
										>
											{copied ? "Copied!" : "Copy my friend code"}
										</Button>
									}
								>
									<View style={styles.codeRow}>
										{/* The passport's portrait is the pig, wearing what she
										    wears (`mode="worn"`). The avatar's default is the
										    leaderboard's hat-as-icon, which drew a paper boat
										    floating on the rose card with no pig under it (and no
										    disc: a rose frame on a rose card). A wallowed pig wears
										    hers inside the aura ring; an unwallowed one gets the
										    ink-outlined disc, so the frame reads on the rose card. */}
										{visibleWallowCount > 0 ? (
											<PrestigeAvatar
												size={PASSPORT_PORTRAIT_RANKED}
												hatId={activeHat}
												bowId={activeSlotIds.active_bow_id}
												prestigeLevel={visibleWallowCount}
												mode="worn"
											/>
										) : (
											<PigAvatar
												size={AVATAR_SIZE[2]}
												hatId={activeHat}
												bowId={activeSlotIds.active_bow_id}
												border={UI_COLORS.border}
												mode="worn"
											/>
										)}
										<View style={styles.codeCol}>
											<ProfileIdentity
												username={username}
												title={activeTitle}
												variant="profile"
											/>
											{/* The friend code, under the name it belongs to. The
											    "your friend code" kicker that floated ABOVE the
											    title read as a label for the title; the copy
											    button below names the code. */}
											{!!handle && discriminator && (
												<T
													role="kicker"
													tone="secondary"
													style={styles.codeHandle}
												>
													{handle}
												</T>
											)}
											{/* Membership is a status printed on the card, not a
											    capsule with a shadow that looks pressable. */}
											<KickerPill
												star={isVip}
												tone={isVip ? "accent" : "secondary"}
												style={styles.memberLine}
											>
												{isVip ? "slop club" : "free range"}
											</KickerPill>
										</View>
									</View>

									{/* Identity-card band — 3-col cluster inside the card,
									    under a dashed rule (a DashedRule: the old top border
									    coloured one side only, which iOS refuses to dash, so
									    it never showed). Lifetime figures live HERE (the
									    standalone "long story" card was folded in
									    2026-07-17); tapping the band opens the full ledger.
									    The numerals share a top line however their labels
									    wrap, and the label says them aloud. The band is a
									    fixed three-up summary (~94pt of text a column on an
									    SE), so its numerals state the chrome ceiling: a
									    five-digit count broke mid-number past it at
									    accessibility sizes. The ledger it opens carries the
									    same figures at full scale. */}
									<DashedRule style={styles.bandRule} />
									<Sticker
										color="rose"
										rotate={0}
										border={0}
										shadow="none"
										radius={RADII.md}
										onPress={openLongStory}
										accessibilityLabel={`Your lifetime story: ${lifetimeTickleCount.toLocaleString()} lifetime tickles, ${activeDays.toLocaleString()} active days, joined ${joinedLabel}`}
										accessibilityHint="Opens the full lifetime ledger"
										style={styles.lifetimeStatsRow}
									>
										<Stat
											label="lifetime tickles"
											maxFontSizeMultiplier={CHROME_TYPE_CAP}
											value={lifetimeTickleCount.toLocaleString()}
											style={styles.lifetimeStatCol}
										/>
										<View style={styles.lifetimeStatDivider} />
										<Stat
											label="active days"
											maxFontSizeMultiplier={CHROME_TYPE_CAP}
											value={activeDays.toLocaleString()}
											style={styles.lifetimeStatCol}
										/>
										<View style={styles.lifetimeStatDivider} />
										<Stat
											label="joined"
											maxFontSizeMultiplier={CHROME_TYPE_CAP}
											value={joinedLabel}
											style={styles.lifetimeStatCol}
										/>
									</Sticker>
								</Sticker>
							</View>

							{/* Your story — the prestige doors, one row each. The Wallow
							    rank card became a row with the one number that matters;
							    the ladder itself lives in the rank sheet. (Me simplified,
							    direction A, 2026-09-20.) "Prestige gear" left 2026-09-22:
							    the regalia has ONE home, and it is that sheet. */}
							<View style={styles.groupWrap}>
								<SectionHeader kicker="your prestige" title="Your story" />
								<View style={styles.group}>
									{/* The rank is said once, in the label (which is also
									    what VoiceOver reads: a NavRow speaks its label, not
									    its badge). The W-pill beside it repeated it. */}
									<NavRow
										icon="crown"
										label={`Wallow rank W${wallowRank}`}
										sub={`${wallowRegaliaOwned(wallowRank)}/${WALLOW_REGALIA_COUNT} regalia · next: ${wallowNextPrizeLabel(wallowRank)}`}
										onPress={() => setWallowOpen(true)}
										accessibilityHint="Opens your Wallow rank and what the next one unlocks"
									/>
									<NavRow
										icon="trophy"
										label="Achievements"
										sub="Ladders for tickling, trading, friends and the dig."
										badge={
											unclaimedAchv > 0 ? (
												<Tag
													label={unclaimedAchv > 99 ? "99+" : String(unclaimedAchv)}
													tone="sun"
													flat
													accessibilityLabel={`${unclaimedAchv} ready to claim`}
												/>
											) : undefined
										}
										onPress={() => router.push("/achievements")}
										accessibilityHint="Opens the achievements grid"
									/>
									{/* A member's Slop Club is a row here, not a pitch — the
									    pitch is for pigs who haven't joined (below). */}
									{IAP_ENABLED && isVip && (
										<NavRow
											glyph="crown"
											label="Slop Club"
											sub={
												hasReferralOnlySlopClub
													? `Companion access through ${referralGrantDateLabel}`
													: "Your companion is waiting in the Pen."
											}
											badge={<Tag label="ACTIVE" tone="sun" flat />}
											onPress={() => router.push("/pen" as Href)}
											accessibilityHint="Opens the Pen, where you choose your companion"
										/>
									)}
								</View>
							</View>

							{/* Invite & redeem — the referral code rides its row with the
							    Share on it; the ladder and the pending list live on
							    Referral Rewards. The redeem box is a sheet, shown only to
							    accounts the server would let redeem. */}
							<View style={styles.groupWrap}>
								<SectionHeader kicker="grow the herd" title="Invite & redeem" />
								<View style={styles.group}>
									{referral?.code && (
										<NavRow
											icon="friends"
											label="Invite new pigs"
											sub={referralRowSub}
											// The Share is the row's ACTION: drawn before the chevron but
											// outside the row's button, so VoiceOver reaches it.
											action={<ReferralShareButton code={referral.code} size="xs" />}
											onPress={() => router.push("/recruits-progress" as Href)}
											accessibilityHint="Opens Referral Rewards. Who's on the way and the reward ladder"
										/>
									)}
									{canRedeemCode && (
										<NavRow
											icon="gift"
											label="Got a friend's referral code?"
											sub="New pigs only · +50 snouts"
											onPress={() => setRedeemOpen(true)}
											accessibilityHint="Opens the box to type a friend's referral code"
										/>
									)}
									{/* The +50 is snouts, so it says so: the pig face that
									    used to follow the bare number read as "+50 pigs". */}
									{codeInviter && (
										<View style={styles.successRow}>
											<BodySm tone="success">
												You&apos;re in, thanks to {codeInviter}! +50 snouts.
											</BodySm>
										</View>
									)}
									<NavRow
										glyph="gift"
										label="Redeem a Golden Ticket"
										sub="Scan or type a code."
										onPress={() => router.push("/scan-code" as Href)}
										accessibilityHint="Opens the code scanner"
									/>
								</View>
							</View>

							{/* Slop Club — one band for pigs who haven't joined: the pig
							    pair, one line, the gold CTA. Plans and prices are the
							    paywall's; the legal links stay because a subscription is
							    sold from here. [E4] */}
							{IAP_ENABLED && !isVip && (
								<Sticker
									color="slopBand"
									rotate={TILT.card}
									radius={RADII.xl}
									pad
								>
									{/* The ribbon clips itself (`clipRadius`), so the band
									    keeps its hard shadow. */}
									<Ribbon label="ONE FRIEND" tone="sun" clipRadius={RADII.xl} />
									<View style={styles.slopHero}>
										<View style={styles.slopPigPair} accessibilityElementsHidden>
											<View style={styles.slopPigRosie}>
												<PigPortrait pigId="rosie" size={PORTRAIT_SIZE} />
											</View>
											<View style={styles.slopPigFriend}>
												<PigPortrait pigId="bandit" size={PORTRAIT_SIZE} />
											</View>
										</View>
										<View style={styles.slopHeroCopy}>
											<KickerPill star={false} tone="secondary">
												Slop Club
											</KickerPill>
											<CardTitle>Give Rosie a friend.</CardTitle>
											<Hand style={styles.slopTagline}>
												A companion in the Pen, the members band, monthly drops.
											</Hand>
										</View>
									</View>
									<Button
										variant="gold"
										full
										style={styles.slopBtn}
										onPress={handleUnlockPro}
										loading={busy}
										accessibilityLabel="Join the Slop Club"
										accessibilityHint="Opens the subscription plans and prices"
									>
										Join the Slop Club
									</Button>
									<BodySm
										tone="secondary"
										align="center"
										style={styles.slopFinePrint}
									>
										Auto-renews. Cancel anytime in Settings.
									</BodySm>
									<View style={styles.slopLegal}>
										<Button
											variant="link"
											size="sm"
											onPress={() =>
												Linking.openURL("https://ticklethepig.com/terms")
											}
											accessibilityLabel="Terms of service"
											accessibilityHint="Opens ticklethepig.com/terms in your browser"
										>
											Terms
										</Button>
										<BodySm tone="secondary">·</BodySm>
										<Button
											variant="link"
											size="sm"
											onPress={() =>
												Linking.openURL("https://ticklethepig.com/privacy")
											}
											accessibilityLabel="Privacy policy"
											accessibilityHint="Opens ticklethepig.com/privacy in your browser"
										>
											Privacy
										</Button>
									</View>
								</Sticker>
							)}

							{/* The back door — one Settings door (name, blocked users,
							    purchases, the two ways out) plus the two rows that are
							    content, not settings. */}
							<View style={styles.groupWrap}>
								<SectionHeader kicker="settings" title="The back door" />
								<View style={styles.group}>
									<NavRow
										icon="gear"
										label="Settings"
										sub="Name, blocked users, purchases, sign out."
										onPress={() => setSettingsOpen(true)}
										accessibilityHint="Opens your account settings"
									/>
									<NavRow
										icon="scroll"
										label="What's new"
										onPress={() => setReleaseNotesOpen(true)}
										accessibilityHint="Opens the release notes"
									/>
									<NavRow
										icon="bell"
										label="Found a bug or have an idea?"
										onPress={openFeedback}
										accessibilityHint="Opens the whisper dialog"
									/>
								</View>

								<Hand tone="secondary" align="center" style={styles.footer}>
									★ tickle the pig · v{Constants.expoConfig?.version ?? "1.0.0"} ★
								</Hand>
							</View>
						</>
					)}
				</ScrollView>
			</SafeAreaView>

			<ReleaseNotesModal
				visible={releaseNotesOpen}
				onClose={() => setReleaseNotesOpen(false)}
			/>
			{/* The blocked list is a room off Settings, so closing it goes back
			    to Settings (it used to land on Me with Settings gone). */}
			<BlockedUsersSheet
				visible={blockedUsersOpen}
				blockerId={session.user.id}
				onClose={() => {
					setBlockedUsersOpen(false);
					backToSettings();
				}}
			/>
			{/* Leaving should ask as warmly as arriving did. [E6] */}
			<ConfirmDialog
				open={signOutOpen}
				title="Sign out of the barn?"
				body="Rosie will be here when you get back."
				confirmLabel="Sign out"
				cancelLabel="Stay"
				confirmHint="Signs this device out and stops its notifications"
				cancelHint="Keeps you signed in and goes back to Settings"
				onCancel={() => {
					setSignOutOpen(false);
					backToSettings();
				}}
				onConfirm={handleSignOut}
			/>
			<ConfirmDialog
				open={deleteOpen}
				title="Delete your account?"
				body="This wipes your username, friends, trades, blessings/curses, owned items, season progress, and achievements. Permanent, no undo. The account is also signed out."
				confirmLabel="Delete"
				cancelLabel="Keep account"
				tone="destructive"
				confirmHint="Erases your account and everything in it. This cannot be undone."
				cancelHint="Keeps your account exactly as it is and goes back to Settings"
				busy={deleting}
				onCancel={() => {
					setDeleteOpen(false);
					backToSettings();
				}}
				onConfirm={async () => {
					if (deleting) return;
					setDeleting(true);
					// Sign the device out whatever the delete returned — a half-failed
					// delete must never strand the player inside the account they just
					// asked us to destroy. (rpc() never rejects; it resolves null.)
					await rpc("delete_my_account");
					await clearPushToken();
					// Account-wide on purpose, unlike Sign out: the account itself is
					// going ("The account is also signed out"), so no device keeps it.
					await supabase.auth.signOut({ scope: "global" });
					setDeleting(false);
					setDeleteOpen(false);
				}}
			/>
			{/* __DEV__ only: no RevenueCat offering configured, so offer the
			    local unlock. Gated at the call site — a production build never
			    sets devUnlockOpen. */}
			<ConfirmDialog
				open={devUnlockOpen}
				title="Slop Club"
				body="Storefront not configured yet (need ASC products + RC offering/paywall). Unlock for free in dev?"
				confirmLabel="Unlock (dev)"
				confirmHint="Flips is_vip locally for this development build"
				onCancel={() => setDevUnlockOpen(false)}
				onConfirm={async () => {
					setDevUnlockOpen(false);
					await rpc("dev_set_vip", { target: true });
					setIsVip(true);
				}}
			/>

			{/* Paid rename dialog — the shared dialog shell (safe-area sizing, a
			    scroll path at 200% type, the a11y modal flags) rather than a
			    fourth hand-rolled backdrop. [E12] */}
			<AdaptiveModalScaffold
				visible={renameOpen}
				onRequestClose={() => {
					if (renameBusy) return;
					setRenameOpen(false);
					backToSettings();
				}}
				bare
				keyboardAware
				dismissOnBackdrop
				contentContainerStyle={styles.dialogContent}
			>
				<Sticker
					color="paper"
					rotate={TILT.dialog}
					radius={RADII.xl}
					pad
					style={styles.dialogCard}
				>
					<CardTitle align="center" accessibilityRole="header">
						Change your name
					</CardTitle>
					<Hand tone="secondary" align="center" style={styles.dialogSub}>
						{renameCostCopy}
					</Hand>
					<TextField
						label="New name"
						labelHidden
						value={renameInput}
						onChangeText={(t) => {
							setRenameInput(t);
							if (renameError) setRenameError(null);
						}}
						placeholder="3–24 characters"
						autoCapitalize="none"
						autoCorrect={false}
						maxLength={24}
						editable={!renameBusy}
						state={renameError ? "error" : "default"}
						errorText={renameError ?? undefined}
					/>
					<View style={styles.dialogButtons}>
						<DialogButtonRow
							confirmLabel="Save"
							cancelLabel="Cancel"
							busy={renameBusy}
							onConfirm={handleRename}
							onCancel={() => {
								setRenameOpen(false);
								backToSettings();
							}}
							cancelHint="Keeps your name and goes back to Settings"
							confirmHint={
								renameCost === 0
									? "Renames you for free"
									: `Spends ${renameCost.toLocaleString()} snouts and renames you`
							}
						/>
					</View>
				</Sticker>
			</AdaptiveModalScaffold>

			{/* "Send an idea to the den" — the whisper dialog. A 3-way kind picker
			    (Chips), a note, and a "Whisper it" commit. On success the body
			    swaps to a one-beat confirmation that auto-dismisses. The picker
			    is one choice of three, so it reads as one: the picked capsule is
			    sun with the heavy outline, the others paper (all three used to
			    wear lilac, so every capsule looked picked), and it announces as
			    a radio group. Its confirm is the shared DialogButtonRow's, the
			    same commit every warm decision dialog wears. */}
			<AdaptiveModalScaffold
				visible={feedbackOpen}
				onRequestClose={() => {
					if (!feedbackBusy) setFeedbackOpen(false);
				}}
				bare
				keyboardAware
				dismissOnBackdrop
				contentContainerStyle={styles.dialogContent}
			>
				<Sticker
					color="paper"
					rotate={TILT.dialog}
					radius={RADII.xl}
					pad
					style={styles.dialogCard}
				>
					{feedbackSent ? (
						// One-beat confirmation — auto-dismisses (~1.5s) or a backdrop tap.
						<CardTitle
							align="center"
							style={styles.sentText}
							accessibilityLiveRegion="polite"
						>
							The bog heard you. Thank you for the whisper.
						</CardTitle>
					) : (
						<>
							<CardTitle align="center" accessibilityRole="header">
								Send an idea to the den
							</CardTitle>
							<View style={styles.chipRow} accessibilityRole="radiogroup">
								{(
									[
										["idea", "an idea"],
										["bug", "something's broken"],
										["love", "a love note"],
									] as [FeedbackKind, string][]
								).map(([k, label]) => (
									<Chip
										key={k}
										label={label}
										role="radio"
										tone={feedbackKind === k ? "sun" : "paper"}
										selected={feedbackKind === k}
										disabled={feedbackBusy}
										onPress={() => setFeedbackKind(k)}
										accessibilityHint="Picks what kind of whisper this is"
									/>
								))}
							</View>
							<TextField
								label="Your whisper"
								labelHidden
								value={feedbackInput}
								onChangeText={(t) => {
									setFeedbackInput(t);
									if (feedbackError) setFeedbackError(null);
								}}
								placeholder="what should the bog know?"
								multiline
								rows={4}
								maxLength={1000}
								editable={!feedbackBusy}
								state={feedbackError ? "error" : "default"}
								errorText={feedbackError ?? undefined}
							/>
							<View style={styles.dialogButtons}>
								<DialogButtonRow
									confirmLabel="Whisper it"
									cancelLabel="Cancel"
									busy={feedbackBusy}
									onConfirm={handleFeedback}
									onCancel={() => setFeedbackOpen(false)}
									confirmHint="Sends this note to the den"
								/>
							</View>
						</>
					)}
				</Sticker>
			</AdaptiveModalScaffold>

			{/* The long story — full lifetime ledger. The shared bottom-sheet
			    panel, which gives the list its own scroll path and retires the
			    hardcoded 380pt cap. [E12] Its title is sentence case like every
			    sibling sheet's; the war's tally ("war wins", a retired mode) is
			    named for what it was, and only shows for a pig who has one. */}
			<Sheet
				open={longStoryOpen}
				onClose={() => setLongStoryOpen(false)}
				kicker="the long story"
				title="All you've done"
			>
				<LedgerRow
					label="lifetime tickles"
					value={lifetimeTickleCount.toLocaleString()}
				/>
				<LedgerRow label="tickles wasted" value={ticklesWasted.toLocaleString()} />
				<LedgerRow label="active days" value={activeDays.toLocaleString()} />
				{warWins > 0 && (
					<LedgerRow label="scuffles won" value={warWins.toLocaleString()} />
				)}
				<LedgerRow
					label="referrals completed"
					value={referralsCompleted.toLocaleString()}
				/>
				<LedgerRow label="snouts" value={snouts.toLocaleString()} />
				<LedgerRow label="joined" value={joinedLabel} />
				<LedgerRow
					label="membership"
					value={isVip ? "Slop Club" : "free range"}
					last
				/>

				<Divider space="sm" />

				{lifetimeAgg ? (
					<>
						<LedgerRow
							label="barn visits made"
							value={lifetimeAgg.barn_visits_made.toLocaleString()}
						/>
						<LedgerRow
							label="barn visits hosted"
							value={lifetimeAgg.barn_visits_hosted.toLocaleString()}
						/>
						<LedgerRow
							label="truffles buried"
							value={lifetimeAgg.truffles_buried.toLocaleString()}
						/>
						<LedgerRow
							label="friend-mound digs"
							value={lifetimeAgg.friend_mound_digs.toLocaleString()}
						/>
						<LedgerRow
							label="blessings sent"
							value={lifetimeAgg.blessings_sent.toLocaleString()}
						/>
						<LedgerRow
							label="curses sent"
							value={lifetimeAgg.curses_sent.toLocaleString()}
						/>
						<LedgerRow
							label="trades fulfilled"
							value={lifetimeAgg.trades_fulfilled.toLocaleString()}
							last
						/>
					</>
				) : lifetimeAggState === "error" ? (
					<EmptyState
						kind="error"
						title="Couldn't tally the rest"
						sub="Your visits, truffles and sends didn't come back."
						flush
						action={
							<Button
								variant="ghost"
								size="sm"
								onPress={loadLifetimeAgg}
								accessibilityLabel="Try again"
								accessibilityHint="Reads your lifetime tallies again"
							>
								Try again
							</Button>
						}
					/>
				) : (
					<LoadingBeat label="tallying it up" />
				)}
			</Sheet>
			{/* Wallow rank — the ladder's ONE home (the endless ladder,
			    2026-09-22): the rung you stand on with its regalia worn from
			    here, the next rung and its prize, every later rung locked, then
			    how to wallow. The dev preview chip walks the four shapes. */}
			<Sheet
				open={wallowOpen}
				onClose={() => setWallowOpen(false)}
				kicker="your prestige"
				title="Wallow rank"
				subtitle={`W${visibleWallowCount} · ${wallowRegaliaOwned(visibleWallowCount)} of ${WALLOW_REGALIA_COUNT} regalia`}
			>
				{__DEV__ && (
					<View style={wallowWallStyles.devRow}>
						<Chip
							label={`Preview W${nextDevWallowRank}`}
							icon="flame"
							tone={devWallowRank !== null ? "sun" : "paper"}
							selected={devWallowRank !== null}
							onPress={() => setDevWallowRank(nextDevWallowRank)}
							accessibilityLabel={`Preview Wallow rank ${nextDevWallowRank}`}
							accessibilityHint="Cycles the rank sheet through W0, W1, W6 and W11"
						/>
					</View>
				)}
				<WallowRankBody
					count={visibleWallowCount}
					xp={seasonXp}
					passXp={passXp}
					wornIds={activeSlotIds}
					wearBusy={wearBusy}
					onWear={wearRegalia}
					onOpenSeason={() =>
						runAfterSheet(
							() => setWallowOpen(false),
							() => router.push("/(tabs)/season" as Href),
						)
					}
				/>
			</Sheet>

			{/* Got a friend's referral code? — the redeem box, shown only to
			    accounts the server would actually let redeem (canRedeemCode
			    mirrors the server gate); an old/active account never sees it. */}
			<Sheet
				open={redeemOpen}
				onClose={() => {
					if (!codeBusy) setRedeemOpen(false);
				}}
				kicker="referrals"
				title="Got a friend's referral code?"
				subtitle="Credits your friend and pays you 50 snouts."
				keyboardAware
			>
				<TextField
					label="Friend's referral code"
					labelHidden
					variant="code"
					value={codeInput}
					onChangeText={(t) => {
						setCodeInput(t.toUpperCase());
						if (codeError) setCodeError(null);
					}}
					placeholder="PIGGY-1234"
					autoCapitalize="characters"
					autoCorrect={false}
					maxLength={10}
					editable={!codeBusy}
					state={codeError ? "error" : "default"}
					errorText={codeError ?? undefined}
				/>
				<Button
					variant="primary"
					full
					style={styles.applyBtn}
					onPress={handleApplyCode}
					disabled={!codeInput.trim()}
					loading={codeBusy}
					accessibilityLabel="Apply this referral code"
					accessibilityHint="Credits your friend and pays you 50 snouts"
				>
					Apply
				</Button>
			</Sheet>

			{/* Settings — the rows that used to end the page. Each one that opens
			    another modal dismisses this sheet first and runs a beat later
			    (the iOS nested-modal handoff gap ActionSheet works around), and
			    comes back here when it closes without finishing (backToSettings).
			    The kicker is the section the door hangs in, not the title again.
			    "Blocked users" is the safety vocabulary every block surface shares
			    (UserSheet's block dialog sends players to it by that name); the Me
			    row's sub line, which said "blocked pigs", now says it too. */}
			<Sheet
				open={settingsOpen}
				onClose={() => setSettingsOpen(false)}
				kicker="the back door"
				title="Settings"
			>
				<View style={styles.group}>
					<NavRow
						icon="edit"
						label="Change your name"
						sub={renameCostCopy}
						onPress={() => runAfterSheet(() => setSettingsOpen(false), openRename)}
						accessibilityHint="Opens the rename dialog and its cost"
					/>
					<NavRow
						icon="lock"
						label="Blocked users"
						onPress={() =>
							runAfterSheet(() => setSettingsOpen(false), () => setBlockedUsersOpen(true))
						}
						accessibilityHint="Opens the list of users you've blocked"
					/>
					<NavRow
						icon="refresh"
						label="Replay the Barn introduction"
						onPress={() =>
							runAfterSheet(() => setSettingsOpen(false), () =>
								showHabitatIntro(session.user.id),
							)
						}
						accessibilityHint="Replays the barn introduction"
					/>
				</View>
				{IAP_ENABLED && (
					<View style={[styles.group, styles.groupGap]}>
						{isVip && !hasReferralOnlySlopClub && (
							<NavRow
								glyph="crown"
								label="Manage subscription"
								onPress={() => runAfterSheet(() => setSettingsOpen(false), handleManage)}
								accessibilityHint="Opens the App Store subscription settings"
							/>
						)}
						<NavRow
							icon="refresh"
							label="Restore purchases"
							onPress={handleRestore}
							accessibilityHint="Re-checks this Apple ID for a Slop Club subscription"
						/>
					</View>
				)}
				<View style={[styles.group, styles.groupGap]}>
					<NavRow
						icon="exit"
						label="Sign out"
						onPress={() =>
							runAfterSheet(() => setSettingsOpen(false), () => setSignOutOpen(true))
						}
						accessibilityHint="Asks before signing this device out"
					/>
					<NavRow
						icon="x"
						label="Delete account"
						tone="danger"
						onPress={() =>
							runAfterSheet(() => setSettingsOpen(false), () => setDeleteOpen(true))
						}
						accessibilityHint="Asks before permanently erasing your account"
					/>
				</View>
			</Sheet>
		</View>
	);
}

// One "label · value" line in the long-story ledger sheet, with a dashed rule
// under it unless it's the last row. The rule is a `DashedRule`: the old
// bottom border set its colour on one side only, and iOS draws a dashed border
// only when all four colours agree ("Unsupported dashed / dotted border
// style"), so it never drew and the rows floated unruled.
function LedgerRow({
	label,
	value,
	last,
}: {
	label: string;
	value: string;
	last?: boolean;
}) {
	return (
		<>
			<View style={styles.ledgerRow}>
				<Body style={styles.ledgerLabel}>{label}</Body>
				<T role="numeral">{value}</T>
			</View>
			{!last && <DashedRule />}
		</>
	);
}

// ── The rank sheet's body: the ladder ───────────────────────────────────────
//
// Direction D off the 2026-09-21 canvas, built as four rungs down one rail:
// the rung you stand on (with the piece it granted, worn from here), the rung
// one pass away and its prize, every later rung locked, and how to wallow.
// It is the ONE place the ladder is explained — the Barn keepsakes and the
// Season tab's Wallow card are doors, not copies.
//
// Nothing here stops at six. The rungs past the set are drawn from the same
// unbounded rule `utils/wallow` states and the server applies, so a W40 pig
// reads a real next rung rather than an ending.

// The inscribed Barn frames, by the name `wallowRankPrize` hands back.
const WALLOW_KEEPSAKE_ART: Record<string, ImageSourcePropType> = {
	Bronze: require("@/assets/images/habitat/prestige/wallow_keepsake_bronze.png"),
	Silver: require("@/assets/images/habitat/prestige/wallow_keepsake_silver.png"),
	Gold: require("@/assets/images/habitat/prestige/wallow_keepsake_gold.png"),
	Celestial: require("@/assets/images/habitat/prestige/wallow_keepsake_celestial.png"),
};

/** A prize's picture: the regalia's product shot, a keepsake frame, the aura ring, or the pair of marks. */
function WallowPrizeArt({
	prize,
	rank,
	size,
	dim = false,
}: {
	prize: WallowRankPrize;
	rank: number;
	size: number;
	dim?: boolean;
}) {
	const art = Math.round(size * PRIZE_ART_FRAC);
	let inner: React.ReactNode = null;
	if (prize.kind === "regalia") {
		const src = HAT_THUMBNAILS_256[prize.hatId] ?? HAT_IMAGES[prize.hatId];
		inner = src ? (
			<Image source={src} style={{ width: art, height: art }} resizeMode="contain" />
		) : (
			<Glyph name="sparkle" size={art} />
		);
	} else if (prize.kind === "keepsake") {
		inner = (
			<Image
				source={WALLOW_KEEPSAKE_ART[prize.frame]}
				style={{ width: art, height: art }}
				resizeMode="contain"
			/>
		);
	} else if (prize.kind === "aura") {
		const ring = wallowAuraArt(rank);
		inner = ring ? (
			<Image source={ring} style={{ width: art, height: art }} resizeMode="contain" />
		) : (
			<Glyph name="halo" size={art} />
		);
	} else {
		// Two Golden Truffles and one Mote — the two marks side by side, each
		// the thing it already is everywhere else in the game.
		const mark = Math.round(art * PRIZE_PAIR_FRAC);
		inner = (
			<View style={wallowWallStyles.prizePair}>
				<Glyph name="truffle" size={mark} />
				<Image source={MOTE_IMAGE} style={{ width: mark, height: mark }} resizeMode="contain" />
			</View>
		);
	}
	return (
		<Sticker
			color={dim ? "cream2" : "paper"}
			rotate={0}
			radius={RADII.md}
			shadow={dim ? "none" : "sm"}
			style={[wallowWallStyles.prizeArt, { width: size, height: size }]}
		>
			{inner}
		</Sticker>
	);
}

/** The quiet line under a prize's name — what KIND of mark it is. */
function prizeSubline(prize: WallowRankPrize, rank: number): string {
	switch (prize.kind) {
		case "regalia":
			return `${prize.slot} · regalia ${rank} of ${WALLOW_REGALIA_COUNT}`;
		case "keepsake":
			return `inscribed W${rank} · on your Barn shelf`;
		case "aura":
			return `aura stage ${prize.stage} · on every portrait`;
		default:
			return "minted to your stash";
	}
}

function WallowRankBody({
	count,
	xp,
	passXp,
	wornIds,
	wearBusy,
	onWear,
	onOpenSeason,
}: {
	count: number;
	xp: number | null;
	passXp: number | null;
	wornIds: Record<string, string | null>;
	wearBusy: string | null;
	onWear: (piece: WallowRegaliaPiece) => void;
	onOpenSeason: () => void;
}) {
	const rank = Math.max(0, Math.floor(count));
	const nextRank = rank + 1;
	// The piece on the rung you stand on. Past the set the crown stays there —
	// a W40 pig still wears her regalia from here, and the rung never goes
	// blank just because the first chapter is behind her.
	const pieceRank = Math.min(rank, WALLOW_REGALIA_COUNT);
	const earned = wallowRegaliaFor(pieceRank);
	const nextPrize = wallowRankPrize(nextRank);
	// One clock, one truth: the rung you stand on states the same rank-clock
	// the next rung strikes through. It used to print the server's LIVE refill
	// (mood, rituals and Streak folded in: "1h 5m" on a sad pig) above a W1
	// card striking "1h" as the current refill, two numbers for one thing. The
	// live figure is the Barn's coin to tell; this sheet is about what a rank
	// grants. (server-tuned through refreshWallowTuning, polish 2026-10-04)
	const currentBaseInterval = formatDurationCompact(rankRegenSeconds(rank));
	const nextBaseInterval = formatDurationCompact(rankRegenSeconds(nextRank));
	const currentVisitHours = wallowVisitCooldownHours(rank);
	const nextVisitHours = wallowVisitCooldownHours(nextRank);
	// The clock is a perk of the first chapter only; past the cap the rung says
	// so, so no later rank reads as a step that went missing. A step that does
	// not actually move (the visit floor is already 3h at W5) is left out
	// rather than drawn as a strike through its own value.
	const refillMoves =
		nextRank <= WALLOW_CLOCK_CAP_RANK && currentBaseInterval !== nextBaseInterval;
	const visitsMove =
		nextRank <= WALLOW_CLOCK_CAP_RANK && currentVisitHours !== nextVisitHours;
	const clockStillMoves = refillMoves || visitsMove;
	// Always four rungs of horizon, and never fewer than the set's last one.
	const laterFrom = rank + 2;
	const laterTo = Math.max(WALLOW_CLOCK_CAP_RANK, rank + 4);
	const later: number[] = [];
	for (let r = laterFrom; r <= laterTo; r += 1) later.push(r);
	const wornColumn = earned ? columnForCategory(earned.slot) : null;
	const wearing = !!earned && wornColumn !== null && wornIds[wornColumn] === earned.hatId;

	return (
		<View style={wallowWallStyles.body}>
			{/* The rung you stand on. */}
			<Sticker
				color="sun"
				rotate={TILT.card}
				radius={RADII.xl}
				pad
				style={wallowWallStyles.rungCard}
			>
				<Tag label="you're here" tone="paper" style={wallowWallStyles.hereTag} />
				<View style={wallowWallStyles.rungHead}>
					<View style={rank === 0 ? wallowWallStyles.auraGhost : undefined}>
						<PrestigeAvatar size={RANK_PORTRAIT} prestigeLevel={rank} />
					</View>
					<View style={wallowWallStyles.rungCopy}>
						<T role="kickerPill" tone="secondary">W{rank} · now</T>
						<CardTitle>{wallowRankLabel(rank)}</CardTitle>
						<BodySm tone="secondary">
							tickle every {currentBaseInterval} · visits every {currentVisitHours}h
						</BodySm>
					</View>
				</View>
				<DashedRule style={wallowWallStyles.rungRule} />
				{earned ? (
					<View style={wallowWallStyles.pieceRow}>
						<WallowPrizeArt
							prize={{ kind: "regalia", label: earned.name, ...earned }}
							rank={pieceRank}
							size={PIECE_ART}
						/>
						<View style={wallowWallStyles.rungCopy}>
							<T role="label">{earned.name}</T>
							<T role="kicker" tone="secondary">
								{earned.slot} · regalia {pieceRank} of {WALLOW_REGALIA_COUNT}
							</T>
						</View>
						<Chip
							label={wearing ? "wearing" : "wear it"}
							tone={wearing ? "sun" : "paper"}
							selected={wearing}
							disabled={wearBusy !== null}
							onPress={() => onWear(earned)}
							accessibilityLabel={
								wearing ? `Wearing the ${earned.name}` : `Wear the ${earned.name}`
							}
							accessibilityHint={
								wearing
									? "Takes it off your pig"
									: "Puts it on your pig"
							}
						/>
					</View>
				) : (
					// W0 keeps direction C's ghost ring: a fresh pig sees the shape
					// the first aura will fill rather than an empty card.
					<Hand tone="secondary">
						your first aura lands the moment you wallow
					</Hand>
				)}
			</Sticker>

			<View style={wallowWallStyles.rail} />

			{/* One pass away. */}
			{nextPrize && (
				<Sticker
					color="paper"
					rotate={0}
					radius={RADII.xl}
					pad
					style={wallowWallStyles.nextCard}
				>
					<Ribbon label="next" tone="sun" clipRadius={RADII.xl} />
					<View style={wallowWallStyles.rungHead}>
						<WallowPrizeArt prize={nextPrize} rank={nextRank} size={PRIZE_ART} />
						<View style={wallowWallStyles.rungCopy}>
							<T role="kickerPill" tone="accent">W{nextRank} · one pass away</T>
							<CardTitle>{nextPrize.label}</CardTitle>
							<T role="kicker" tone="secondary">
								{prizeSubline(nextPrize, nextRank)}
							</T>
						</View>
					</View>
					{clockStillMoves ? (
						<View style={wallowWallStyles.ledger}>
							{refillMoves && (
								<View style={wallowWallStyles.deltaRow}>
									<BodySm tone="secondary">Tickle refill</BodySm>
									<View style={wallowWallStyles.deltaPair}>
										<BodySm tone="secondary" style={wallowWallStyles.struck}>
											{currentBaseInterval}
										</BodySm>
										<BodySm>{nextBaseInterval}</BodySm>
									</View>
								</View>
							)}
							{visitsMove && (
								<View style={wallowWallStyles.deltaRow}>
									<BodySm tone="secondary">Friend visits</BodySm>
									<View style={wallowWallStyles.deltaPair}>
										<BodySm tone="secondary" style={wallowWallStyles.struck}>
											{currentVisitHours}h
										</BodySm>
										<BodySm>{nextVisitHours}h</BodySm>
									</View>
								</View>
							)}
						</View>
					) : (
						<Hand tone="accent" style={wallowWallStyles.capNote}>
							{WALLOW_CLOCK_CAP_NOTE}
						</Hand>
					)}
				</Sticker>
			)}

			<View style={wallowWallStyles.rail} />

			{/* Every later rung. Past the set the group says so in its kicker:
			    the ladder keeps paying, it just stops being a set. */}
			<View style={wallowWallStyles.laterGroup}>
				{laterFrom > WALLOW_CLOCK_CAP_RANK && (
					<KickerPill>then, forever</KickerPill>
				)}
				<Sticker color="paper" rotate={0} radius={RADII.xl} pad>
					{later.map((r) => {
						const prize = wallowRankPrize(r);
						if (!prize) return null;
						const clockLine =
							r <= WALLOW_CLOCK_CAP_RANK
								? `tickle every ${formatDurationCompact(rankRegenSeconds(r))} · visits every ${wallowVisitCooldownHours(r)}h`
								: prizeSubline(prize, r);
						return (
							<ListRow
								key={r}
								flat
								leading={
									<WallowPrizeArt prize={prize} rank={r} size={LATER_ART} dim />
								}
								title={`W${r} · ${prize.label}`}
								sub={clockLine}
								trailing={<Glyph name="lock" size={ART_SIZE.glyphSm} />}
								accessibilityLabel={`Wallow rank ${r}, locked: ${prize.label}`}
							/>
						);
					})}
				</Sticker>
			</View>

			{/* How to wallow — the one door out, and the pass it is measured in. */}
			<Sticker
				color="cream2"
				rotate={0}
				radius={RADII.lg}
				shadow="none"
				pad
				style={wallowWallStyles.howBand}
			>
				<View style={wallowWallStyles.howHead}>
					<KickerPill tone="accent">how to wallow</KickerPill>
					<HandLink
						accent
						glyph="arrowRight"
						onPress={onOpenSeason}
						accessibilityLabel="Open the Season tab"
						accessibilityHint="Closes this sheet and opens the season pass"
					>
						Season tab
					</HandLink>
				</View>
				{passXp ? (
					<>
						<ProgressTrack
							value={xp ?? 0}
							max={passXp}
							tone="sun"
							accessibilityLabel="XP into this pass"
						/>
						<Hand tone="secondary">
							{(xp ?? 0).toLocaleString()} / {passXp.toLocaleString()} XP into this pass
						</Hand>
					</>
				) : (
					<Hand tone="secondary">
						Earn one whole pass of season XP, then wallow from the Season tab.
					</Hand>
				)}
			</Sticker>
		</View>
	);
}

const styles = StyleSheet.create({
	container: { flex: 1, backgroundColor: UI_COLORS.surfaceMuted },
	safe: { flex: 1 },
	content: {
		paddingHorizontal: PAGE_PAD,
		paddingTop: PAGE_PAD,
		paddingBottom: TAB_SAFE,
		gap: SPACE.lg,
	},
	// The crown carries its own PAGE_PAD; the scroll already pads its sides.
	crown: { paddingHorizontal: 0, paddingTop: 0 },
	codeWrap: {
		position: "relative",
		paddingTop: SPACE.md,
	},
	codeTape: {
		position: "absolute",
		top: 0,
		left: SPACE.xxl,
		zIndex: 2,
	},
	codeRow: {
		flexDirection: "row",
		alignItems: "center",
	},
	codeCol: { flex: 1, minWidth: 0, marginLeft: SPACE.md },
	codeHandle: { marginTop: SPACE.xxs },
	// Membership, printed on the card under the handle: the tracked caps of a
	// field on an ID, accent with the star for a Slop Club member. Status,
	// not a sales pitch, and nothing about it says "press me".
	memberLine: { marginTop: SPACE.xs },
	// 3-col lifetime-stats band inside the identity card: a dashed rule
	// separates it from the avatar/handle; inner hairline verticals divide the
	// three columns. Tapping it opens the long-story ledger.
	bandRule: { marginTop: SPACE.card },
	lifetimeStatsRow: {
		flexDirection: "row",
		alignItems: "stretch",
		paddingTop: SPACE.md,
	},
	// Top-aligned, so the three numerals share one line however their labels
	// wrap ("LIFETIME TICKLES" takes two lines; centring dropped 10 and
	// Sep 2026 half a line below 452). The side pad keeps a long value (Sep
	// 2026 at large type) off the hairlines.
	lifetimeStatCol: {
		flex: 1,
		justifyContent: "flex-start",
		paddingHorizontal: SPACE.xs,
	},
	lifetimeStatDivider: {
		width: 1,
		backgroundColor: UI_COLORS.uiMuted,
		marginVertical: SPACE.xs,
	},
	// A titled group of rows: the section header (it owns the gap below
	// itself), then the NavRow stack.
	groupWrap: {},
	group: { gap: SPACE.sm },
	groupGap: { marginTop: SPACE.md },
	// ── Slop Club band (non-members) ──────────────────────────────
	slopHero: {
		flexDirection: "row",
		alignItems: "center",
		gap: SPACE.sm,
	},
	slopPigPair: {
		width: SLOP_PAIR_W,
		height: SLOP_PAIR_H,
		position: "relative",
		flexShrink: 0,
	},
	slopPigRosie: {
		position: "absolute",
		left: 0,
		top: SPACE.sm,
		transform: [{ rotate: "-3deg" }],
	},
	slopPigFriend: {
		position: "absolute",
		right: 0,
		top: 0,
		transform: [{ rotate: "3deg" }],
	},
	slopHeroCopy: { flex: 1, minWidth: 0 },
	slopTagline: { marginTop: SPACE.xs },
	slopBtn: { marginTop: SPACE.card },
	slopLegal: {
		flexDirection: "row",
		justifyContent: "center",
		alignItems: "center",
		gap: SPACE.sm,
		marginTop: SPACE.sm,
	},
	slopFinePrint: { marginTop: SPACE.sm },
	// ── Redeem a code ──────────────────────────────────────────────
	applyBtn: { marginTop: SPACE.sm },
	successRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: SPACE.xs,
		paddingHorizontal: SPACE.card,
	},
	// ── Settings ───────────────────────────────────────────────────
	footer: { marginTop: SPACE.md },
	// ── Dialog shells ──────────────────────────────────────────────
	// The sticker tilts and wears the hard shadow; give both room inside the
	// bare scaffold frame.
	dialogContent: { padding: SPACE.sm },
	dialogCard: { gap: SPACE.sm },
	dialogSub: { marginBottom: SPACE.xs },
	dialogButtons: { alignSelf: "stretch", marginTop: SPACE.sm },
	chipRow: {
		flexDirection: "row",
		flexWrap: "wrap",
		gap: SPACE.sm,
		justifyContent: "center",
	},
	sentText: { paddingVertical: SPACE.md },
	// ── Long-story ledger ──────────────────────────────────────────
	ledgerRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: SPACE.md,
		paddingVertical: SPACE.md,
	},
	ledgerLabel: { flex: 1, minWidth: 0 },
	});

const wallowWallStyles = StyleSheet.create({
	body: { paddingBottom: SPACE.sm },
	devRow: { flexDirection: "row", justifyContent: "flex-end", marginBottom: SPACE.sm },
	// ── a rung ───────────────────────────────────────────────────────────
	// The tape label overhangs the card's top-left corner, so the rung does
	// not clip; the NEXT card does, because its ribbon crosses a corner.
	rungCard: { marginTop: SPACE.sm, gap: SPACE.sm },
	hereTag: {
		position: "absolute",
		top: -SPACE.sm,
		left: SPACE.md,
		transform: [{ rotate: `${TILT.tape}deg` }],
	},
	rungHead: { flexDirection: "row", alignItems: "center", gap: SPACE.md },
	rungCopy: { flex: 1, minWidth: 0 },
	rungRule: { marginTop: SPACE.xs },
	// W0's dashed "your first aura" ring (direction C) — the shape the ring
	// will fill, drawn around the bare portrait.
	auraGhost: {
		borderWidth: BORDER.ink,
		borderStyle: "dashed",
		borderColor: UI_COLORS.uiMuted,
		borderRadius: RADII.pill,
		padding: SPACE.xs,
	},
	pieceRow: {
		minHeight: TAP_MIN,
		flexDirection: "row",
		alignItems: "center",
		gap: SPACE.sm,
	},
	// The prize's frame: one square of paper, the picture centred in it.
	prizeArt: { alignItems: "center", justifyContent: "center" },
	prizePair: { flexDirection: "row", alignItems: "center", gap: SPACE.xxs },
	// ── the rail between rungs ───────────────────────────────────────────
	rail: {
		width: BORDER.ink,
		height: STEP_DROP,
		marginLeft: RANK_PORTRAIT / 2,
		backgroundColor: UI_COLORS.uiMuted,
	},
	// ── one pass away ────────────────────────────────────────────────────
	// The NEXT ribbon clips itself (`clipRadius`), so the card keeps the hard
	// shadow its neighbours wear.
	nextCard: { gap: SPACE.sm },
	ledger: { gap: SPACE.xxs },
	deltaRow: {
		minHeight: SPACE.xl,
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: SPACE.sm,
	},
	// The old value, then the new one. No arrow: the strike says which is which.
	deltaPair: { flexDirection: "row", alignItems: "center", gap: SPACE.sm },
	struck: { textDecorationLine: "line-through" },
	capNote: { marginTop: SPACE.xxs },
	// ── the rungs after that ─────────────────────────────────────────────
	laterGroup: { gap: SPACE.xs },
	// ── how to wallow ────────────────────────────────────────────────────
	howBand: { marginTop: SPACE.lg, gap: SPACE.xs },
	howHead: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: SPACE.sm,
	},
});
