// The Barn's top-right corner: the coin. It is the LIVE number — how many
// tickles you can spend right now, out of how many — and it carries every
// other live thing with it: the streak stamped on its shoulder, the regen clock
// as one hand line under it, and (only while one is running) a lucky-pig ribbon
// hanging under that line. The permanent Wallow rank is a gilt tag tucked
// behind the count — part of the counter, never a layer on Rosie (the prestige
// spec, 2026-09-22). The permanent tickle total lives across the sky on
// `EarnedStamp` and never comes over here.
//
// The rule this sets (taste-standard, 2026-09-13): a transient state joins the
// coin's corner as a line or a tag — it never gets a sticker of its own.
// From the two-corner layout (E) in docs/design/claude-design/barn/coin.html.
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Glyph, Hand, Label, T, Tag } from "./ui";
import {
	BORDER,
	CHROME_TYPE_CAP,
	OPACITY,
	PRESSED,
	RADII,
	SHADOW_SM,
	SPACE,
	STICKER_SHADOW,
	WHIMSY,
} from "@/constants/theme";
import { formatClockMS } from "@/utils/duration";

// --- ART -------------------------------------------------------------------
// Drawing geometry for one object, in points — the coin is a picture, so none
// of these borrow a step off the spacing scale.
const COIN = 100;
// The minted ring inside the rim.
const RING_INSET = 6;
// The sparkle chip on the coin's top-left edge, and how far it overhangs.
const CHIP = 30;
const CHIP_OVERHANG = -8;
const CHIP_GLYPH = 18;
// The streak stamp on the coin's lower-right shoulder: how far it overlaps
// the rim, and the flame riding it.
const STAMP_OVERLAP = -14;
const STAMP_RIGHT = 10;
const STREAK_GLYPH = 16;
// The Wallow-rank tag, tucked BEHIND the count on the coin's left shoulder —
// the rank mark is part of the counter, never a layer on Rosie (the prestige
// spec, 2026-09-22). It is drawn before the coin so the rim laps over its
// right end; the gilt edge and `W<n>` are what peek out. `RANK_TUCK` is how
// far its right edge runs under the rim, and the tag's own right padding
// clears that tuck so the numeral itself never slides under the coin.
// `RANK_TOP` rides it on the shoulder, clear of the sparkle chip above.
const RANK_TUCK = 14;
// The tag's right padding: the tuck plus a hair, so `W<n>` stops before the
// rim. Drawing geometry like the rest of this block, not a spacing step.
const RANK_PAD_UNDER = 18;
const RANK_TOP = 40;
// The room the coin keeps under itself for the stamp's overhang plus its hard
// shadow, so the clock line and the ribbon start BELOW the flame instead of
// under it. Reserved whether or not a streak is running, so nothing below the
// coin jumps when one starts (the lucky-pig ribbon sat on the flame, 2026-09-17).
const STAMP_ROOM = -STAMP_OVERLAP + SHADOW_SM.shadowOffset.height;
// Leans: the coin sits a touch clockwise, the marks on it a touch counter, so
// the corner reads as stuck on by hand rather than laid out.
const COIN_TILT = "4deg";
const CHIP_TILT = "-8deg";
const STAMP_TILT = "-3deg";
const RANK_TILT = "-5deg";
const RIBBON_TILT = "-1.5deg";
// The clock line is hand ink on the sky, so it wears a hairline of ink shadow
// to stay legible on a bright background — a text shadow, not a pill.
const CLOCK_SHADOW = { width: 0, height: 1 };
const CLOCK_SHADOW_RADIUS = 2;

interface Props {
	/** Tickles banked right now. */
	count: number;
	/** The bank's ceiling. Over-cap banks read "banked" instead of "of N". */
	cap: number;
	/** Days in the current tickle streak; 0 hides the stamp. */
	streak: number;
	/** The regen snapshot from the last stats fetch — null while unknown. */
	nextRegenSeconds: number | null;
	/** The true regen period (VIP, blessings, curses folded in). */
	regenSeconds: number;
	/** When that snapshot was taken, so the line can tick between fetches. */
	fetchedAtMs: number;
	/** The bank grew while we stared — ask for a quiet resync. */
	onRegenElapsed?: () => void;
	/** A live window on the bank ("Lucky pig · 3 left"), or nothing. */
	ribbon?: string;
	/** Permanent Wallow rank. 0 (or absent) shows the counter alone. */
	wallowRank?: number;
	/** Tap on the coin: the bank's own explanation (a toast). */
	onPress: () => void;
	/** Tap on the streak stamp: the share sheet. */
	onShareStreak?: () => void;
	/** Whether the bank has loaded at all — the numeral mutes while it hasn't. */
	loaded?: boolean;
	/** Give the countdown a solid surface over a detailed scene. */
	highContrastClock?: boolean;
}

/**
 * The seconds until the next tickle lands, ticking off the last fetch. Repeat
 * reads used to re-show the same frozen snapshot; this subtracts the wall
 * clock once a second, rolls into the next cycle when one has landed, and asks
 * for a quiet resync once per snapshot when it does.
 */
function useRegenCountdown(
	nextRegenSeconds: number | null,
	regenSeconds: number,
	fetchedAtMs: number,
	live: boolean,
	onElapsed?: () => void,
) {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		if (!live || nextRegenSeconds == null) return;
		setNow(Date.now());
		const id = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(id);
	}, [live, nextRegenSeconds, fetchedAtMs]);
	const raw =
		live && nextRegenSeconds != null
			? nextRegenSeconds - Math.floor((now - fetchedAtMs) / 1000)
			: null;
	const rolled = raw != null && raw <= 0;
	// One resync per snapshot: the fetch that answers moves `fetchedAtMs`, which
	// re-arms this for the next cycle.
	const asked = useRef<number | null>(null);
	useEffect(() => {
		if (!rolled || asked.current === fetchedAtMs) return;
		asked.current = fetchedAtMs;
		onElapsed?.();
	}, [rolled, fetchedAtMs, onElapsed]);
	if (raw == null) return null;
	if (!rolled) return raw;
	const period = Math.max(1, regenSeconds);
	return ((raw % period) + period) % period || period;
}

export function TickleCoin({
	count,
	cap,
	streak,
	nextRegenSeconds,
	regenSeconds,
	fetchedAtMs,
	onRegenElapsed,
	ribbon,
	wallowRank = 0,
	onPress,
	onShareStreak,
	loaded = true,
	highContrastClock = false,
}: Props) {
	const rank = Math.max(0, Math.floor(wallowRank));
	const full = count >= cap;
	const remaining = useRegenCountdown(
		nextRegenSeconds,
		regenSeconds,
		fetchedAtMs,
		loaded && !full,
		onRegenElapsed,
	);
	const capLine = count > cap ? "banked" : `of ${cap}`;
	const spoken = [
		`${count} ${capLine === "banked" ? "tickles banked" : `of ${cap} tickles ready`}`,
		streak > 0 ? `${streak} day streak` : "",
		remaining != null ? `next in ${formatClockMS(remaining)}` : "",
		ribbon ?? "",
	]
		.filter(Boolean)
		.join(", ");

	return (
		<View style={styles.corner}>
			<View style={styles.coinWrap}>
				{/* THE RANK IS A TAG BEHIND THE COUNT. Drawn first so the rim
				    laps over its right end — the gilt edge and `W<n>` are all
				    that show. Nothing at W0. */}
				{rank > 0 ? (
					<View
						accessible
						accessibilityLabel={`Wallow Rank ${rank}`}
						style={styles.rankTag}
					>
						<Label numberOfLines={1} maxFontSizeMultiplier={CHROME_TYPE_CAP}>
							W{rank}
						</Label>
					</View>
				) : null}
				<Pressable
					onPress={onPress}
					accessibilityRole="button"
					accessibilityLabel={spoken}
					accessibilityHint="Shows when your next tickle arrives"
					style={({ pressed }) => [styles.coin, pressed && styles.coinPressed]}
				>
					<View pointerEvents="none" style={styles.ring} />
					<View style={styles.chip}>
						<Glyph name="sparkle" size={CHIP_GLYPH} />
					</View>
					{/* THE COIN IS A DRAWING. Its face holds the count at the size the
					    coin was cut for; past CHROME_TYPE_CAP the "25" overflowed the rim
					    and "of 25" fell behind the streak stamp (accessibility-large,
					    2026-10-04). Every word on the coin states the chrome ceiling;
					    the spoken label carries the whole sentence at any size. */}
					<T
						role="displayLg"
						tone={loaded && count > 0 ? "primary" : "secondary"}
						numberOfLines={1}
						maxFontSizeMultiplier={CHROME_TYPE_CAP}
						style={styles.numeral}
					>
						{loaded ? count : "·"}
					</T>
					<Hand
						tone="secondary"
						numberOfLines={1}
						maxFontSizeMultiplier={CHROME_TYPE_CAP}
						style={styles.cap}
					>
						{capLine}
					</Hand>
				</Pressable>
				{/* THE STREAK IS A STAMP ON THE SHOULDER. Absolute and overlapping
				    the rim, so the coin's size never depends on whether a streak is
				    running, and the fire stays loud without a row of its own. */}
				{streak > 0 ? (
					<Pressable
						onPress={onShareStreak}
						disabled={!onShareStreak}
						hitSlop={SPACE.sm}
						accessibilityRole="button"
						accessibilityLabel={`Share your ${streak}-day tickle streak`}
						accessibilityHint="Opens the share sheet with your streak"
						style={({ pressed }) => [styles.stamp, pressed && styles.stampPressed]}
					>
						<Glyph name="flame" size={STREAK_GLYPH} />
						<Label maxFontSizeMultiplier={CHROME_TYPE_CAP}>{streak}</Label>
					</Pressable>
				) : null}
			</View>
			{/* The regen clock: one hand line, nothing to tap. Gone while the bank
			    is full — a full bank has nothing to count down to. */}
			{remaining != null ? (
				<Hand
					tone="onDark"
					numberOfLines={1}
					maxFontSizeMultiplier={CHROME_TYPE_CAP}
					style={highContrastClock ? styles.backedClock : styles.clock}
				>
					+1 in {formatClockMS(remaining)}
				</Hand>
			) : null}
			{ribbon ? (
				<Tag
					label={ribbon}
					tone="sun"
					glyph="sparkle"
					maxFontSizeMultiplier={CHROME_TYPE_CAP}
					style={styles.ribbon}
				/>
			) : null}
		</View>
	);
}

const styles = StyleSheet.create({
	// The whole corner hangs off the right edge: coin, then line, then tag,
	// each right-aligned under the one above.
	corner: {
		alignItems: "flex-end",
		gap: SPACE.xs,
	},
	coinWrap: {
		width: COIN,
		height: COIN,
		marginBottom: STAMP_ROOM,
	},
	coin: {
		width: COIN,
		height: COIN,
		borderRadius: RADII.pill,
		borderWidth: BORDER.heavy,
		borderColor: WHIMSY.ink,
		backgroundColor: WHIMSY.paper,
		alignItems: "center",
		justifyContent: "center",
		transform: [{ rotate: COIN_TILT }],
		// The full sticker shadow: the coin is the corner's one big object.
		...STICKER_SHADOW,
	},
	coinPressed: {
		...PRESSED,
		transform: [{ rotate: COIN_TILT }, { translateX: SPACE.xxs }, { translateY: SPACE.xxs }],
		elevation: 0,
	},
	// The minted ring: a dashed hairline just inside the rim.
	ring: {
		position: "absolute",
		top: RING_INSET,
		left: RING_INSET,
		right: RING_INSET,
		bottom: RING_INSET,
		borderRadius: RADII.pill,
		borderWidth: BORDER.ink,
		borderStyle: "dashed",
		borderColor: WHIMSY.ink,
		opacity: OPACITY.rule,
	},
	chip: {
		position: "absolute",
		top: CHIP_OVERHANG,
		left: CHIP_OVERHANG,
		width: CHIP,
		height: CHIP,
		borderRadius: RADII.pill,
		borderWidth: BORDER.ink,
		borderColor: WHIMSY.ink,
		backgroundColor: WHIMSY.rose,
		alignItems: "center",
		justifyContent: "center",
		transform: [{ rotate: CHIP_TILT }],
		...SHADOW_SM,
	},
	numeral: {
		// The numeral sits on the coin's centre; the role's line box would push
		// it a hair low against the cap line beneath it.
		marginTop: -SPACE.xs,
	},
	cap: {
		marginTop: -SPACE.xs,
	},
	stamp: {
		position: "absolute",
		bottom: STAMP_OVERLAP,
		right: STAMP_RIGHT,
		flexDirection: "row",
		alignItems: "center",
		gap: SPACE.xs,
		paddingLeft: SPACE.xs,
		paddingRight: SPACE.sm,
		paddingVertical: SPACE.xxs,
		borderRadius: RADII.md,
		borderWidth: BORDER.ink,
		borderColor: WHIMSY.ink,
		backgroundColor: WHIMSY.sun,
		transform: [{ rotate: STAMP_TILT }],
		...SHADOW_SM,
	},
	// The gilt rank tag: paper-craft ink border, hard small shadow, and the
	// right padding that keeps its label clear of the rim it slides under.
	rankTag: {
		position: "absolute",
		top: RANK_TOP,
		right: COIN - RANK_TUCK,
		paddingLeft: SPACE.xs,
		paddingRight: RANK_PAD_UNDER,
		paddingVertical: SPACE.xxs,
		borderRadius: RADII.sm,
		borderWidth: BORDER.ink,
		borderColor: WHIMSY.ink,
		// The Wallow-rank gilt, the same token the portrait badge wears.
		backgroundColor: WHIMSY.prestige,
		transform: [{ rotate: RANK_TILT }],
		...SHADOW_SM,
	},
	stampPressed: {
		...PRESSED,
		transform: [{ rotate: STAMP_TILT }, { translateX: SPACE.xxs }, { translateY: SPACE.xxs }],
		elevation: 0,
	},
	clock: {
		// No extra lead: `STAMP_ROOM` on the coin already clears the flame.
		textShadowColor: WHIMSY.ink,
		textShadowOffset: CLOCK_SHADOW,
		textShadowRadius: CLOCK_SHADOW_RADIUS,
	},
	backedClock: {
		backgroundColor: WHIMSY.ink,
		borderRadius: RADII.sm,
		overflow: "hidden",
		paddingHorizontal: SPACE.sm,
		paddingVertical: SPACE.xxs,
	},
	ribbon: {
		transform: [{ rotate: RIBBON_TILT }],
	},
});
