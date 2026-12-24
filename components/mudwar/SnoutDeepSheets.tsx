// The Snout Deep dialogs on the reveal family's Ledger (docs/reveal-family-
// spec.md §1): the tally — the tied receipt (§5.7) and the woke receipt (§5.8)
// — and the how-it-works ledger. (No layer-clear sheet: a loose truffle is
// the footer's decision, §5.5.) One left edge, lines not cards, two solid
// rules bracketing the body, one gold primary, a hand-link secondary. This is
// the interim ledger markup until `RevealSheet` / `LedgerRow` land as
// primitives; the grammar is theirs so the swap is a rename.
//
// The tally (2026-09-13): a before → now sticker in the Barn's counter role,
// then one row per find landing ~350 ms apart top to bottom; as each lands
// the top number rolls up by its tickles. A tap anywhere on the body hurries
// it (every row lands, the number settles). Under Reduce Motion everything is
// present at once. The server's receipt may correct the numbers while the
// roll-up runs (`reconcileReceipt`): the target re-aims, the roll never
// restarts.
//
// The bag (2026-09-16): what the dig rolled into the Satchel is the tally's
// LAST beat, not a line above the count — the bag glyph, each find dropping
// onto its own paper tile one after another, and the bag's standing under
// them. It lands a stagger after the last row (or as soon as the server's
// receipt names the roll, when that comes later), so the eye reads tickles
// first and things second. A find the full bag turned away sits on a ghost
// tile: the catalog's never-carried grammar, because it is not yours.
import { createContext, useContext, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Pressable, StyleSheet, View } from "react-native";
import { AdaptiveModalScaffold, Button, Glyph, Hand, Icon, Kicker, KickerPill, PageTitle, Shovel, Snout, Sticker, T, Trotter } from "../ui";
import type { SatchelFindId } from "@/constants/satchel";
import { ART_SIZE, BORDER, RADII, SPACE, UI_COLORS, WHIMSY } from "@/constants/theme";
import { useMotionPolicy } from "@/hooks/useMotionPolicy";
import { popIn } from "@/utils/motionRecipes";
import {
  type DigReceipt,
  type DigReceiptRow,
  type FindTone,
} from "@/utils/snoutDeep";
import { satchelReceiptCopy, type SatchelReceiptRoll } from "@/utils/satchel";
import { FindTile } from "../satchel/FindTile";
import { FindMark } from "./FindMark";
import { Hungerer } from "./Hungerer";

// The caller sets this from the live season. A preview never changes dig fiction.
export const FarmDigContext = createContext(false);

// --- ART -------------------------------------------------------------------
// The reveal family's one width, and the ledger's fixed columns: the mark
// disc (the detail-card art step) with the painted mark on it (a row glyph —
// a step under the disc so it reads as a mark, not art), and the value
// column's ceiling so a long title never crushes it.
const MARK_DISC = ART_SIZE.glyph;
const MARK_ART = ART_SIZE.glyphSm;
const VALUE_MAX_W = 88;
// The arrow between before and now — a mark beside two numerals.
const ARROW = ART_SIZE.glyphSm;
// The bag on the receipt: the detail-card art step, like the mark discs.
const BAG_ART = ART_SIZE.glyph;

// --- MOTION ----------------------------------------------------------------
// The tally's cadence (spec §5.7): rows land ~350 ms apart — a beat per find,
// slower than any MOTION_DURATION step because each row is read, not just
// seen — after a first-row beat that lets the sheet's own pop-in settle. The
// count rolls toward its target a tick at a time, closing a quarter of the
// gap per tick so a big Boom lands in a few ticks and a +3 in three.
export const ROW_STAGGER_MS = 350;
const FIRST_ROW_MS = 450;
// The finds drop onto their tiles half a row apart once the bag has landed —
// each is a thing, but the bag is one beat, not a second ledger.
export const FIND_DROP_MS = ROW_STAGGER_MS / 2;
const COUNT_TICK_MS = 40;
const COUNT_ROLL_DIVISOR = 4;

// The bag beat when the server's receipt names no roll at all: the block still
// lands, with the bag and the plain truth (2026-09-17 §5) — a silent bag reads
// as a defect, not as "nothing happened".
const EMPTY_ROLL: SatchelReceiptRoll = { found: [], lost: [], count: null, cap: null };
const EMPTY_BAG_COPY = { kicker: "the satchel", line: "nothing for the bag this dig" };

const TONE_FILL: Readonly<Record<FindTone, string>> = {
  paper: WHIMSY.paper,
  sun: WHIMSY.sun,
  sage: WHIMSY.sage,
  rose: WHIMSY.rose,
  roseDeep: WHIMSY.roseDeep,
  lilac: WHIMSY.lilac,
};

// ── The ledger grammar ──────────────────────────────────────────────────────

function LedgerRow({
  first,
  mark,
  title,
  sub,
  value,
  valueNode,
  onPress,
  pressLabel,
  pressHint,
}: {
  first: boolean;
  mark: ReactNode;
  title: string;
  sub?: string;
  value?: string;
  /** The value column drawn as a node (the tally's numeral); wins over `value`. */
  valueNode?: ReactNode;
  /** The row is a door (the uncrewed truffle row's join line). */
  onPress?: () => void;
  pressLabel?: string;
  pressHint?: string;
}) {
  const body = (
    <>
      {mark}
      <View style={styles.words}>
        <T role="body">
          {title}
        </T>
        {sub ? (
          <Hand tone={onPress ? "accent" : "secondary"}>
            {sub}
          </Hand>
        ) : null}
      </View>
      {valueNode ??
        (value ? (
          <Hand align="right" style={styles.value}>
            {value}
          </Hand>
        ) : null)}
    </>
  );
  if (onPress) {
    return (
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={pressLabel ?? [title, sub].filter(Boolean).join(", ")}
        accessibilityHint={pressHint}
        onPress={onPress}
        style={[styles.row, !first && styles.rowRule]}
      >
        {body}
      </Pressable>
    );
  }
  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={[title, sub, value].filter(Boolean).join(", ")}
      style={[styles.row, !first && styles.rowRule]}
    >
      {body}
    </View>
  );
}

function MarkDisc({ tone, children }: { tone: FindTone; children: ReactNode }) {
  return <View style={[styles.disc, { backgroundColor: TONE_FILL[tone] }]}>{children}</View>;
}

function Ledger({ children }: { children: ReactNode }) {
  return <View style={styles.ledger}>{children}</View>;
}

/** The family's frame: heading in the close rail's row, the popIn entrance,
 *  the 24pt inset. */
function LedgerSheet({
  visible,
  onClose,
  onDismiss,
  animationType = "slide",
  closeLabel,
  kicker,
  title,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  /** The native Modal finished dismissing (see DigReceiptSheet). */
  onDismiss?: () => void;
  /** "none" to vanish instead of slide — the way OUT when the dig itself is next. */
  animationType?: "slide" | "none";
  closeLabel: string;
  kicker: string;
  title: string;
  children: ReactNode;
}) {
  const policy = useMotionPolicy();
  const scale = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!visible) {
      scale.setValue(0);
      opacity.setValue(0);
      return;
    }
    const anim = popIn(scale, opacity, policy);
    anim.start();
    return () => anim.stop();
  }, [visible, policy, scale, opacity]);
  return (
    <AdaptiveModalScaffold
      visible={visible}
      onRequestClose={onClose}
      onDismiss={onDismiss}
      animationType={animationType}
      sheet
      showCloseButton
      closeLabel={closeLabel}
      closeRowContent={
        <View style={styles.heading}>
          <Kicker>{kicker}</Kicker>
          <PageTitle>{title}</PageTitle>
        </View>
      }
      contentContainerStyle={styles.sheet}
    >
      <Animated.View style={{ opacity, transform: [{ scale }] }}>{children}</Animated.View>
    </AdaptiveModalScaffold>
  );
}

// ── The payoff — the tally (§5.7 tied · §5.8 woke) ──────────────────────────

function receiptRowMark(row: DigReceiptRow) {
  return (
    <MarkDisc tone={row.tone}>
      <FindMark kind={row.mark} variant={row.variant} size={MARK_ART} />
    </MarkDisc>
  );
}

/** The tally row's value column: the tickles in accent Caprasimo; "his" /
 *  "lost" in mute for what he took (the truffle, a thing from the pouch); the
 *  plain hand value for a row that pays none ("kept", Pass XP). */
function tallyValue(row: DigReceiptRow): ReactNode {
  if (row.lost) {
    return (
      <Hand tone="secondary" align="right" style={styles.value}>
        {row.value}
      </Hand>
    );
  }
  if (row.tickles != null) {
    return (
      <T role="numeral" tone="accent" align="right" style={styles.value}>
        +{row.tickles}
      </T>
    );
  }
  return (
    <Hand align="right" style={styles.value}>
      {row.value}
    </Hand>
  );
}

/** One row of the tally, landing when its turn comes (the popIn recipe; under
 *  Reduce Motion it is simply there). Unlanded rows keep their height so the
 *  sheet never grows row by row. */
function TallyRow({
  row,
  first,
  landed,
  onJoin,
}: {
  row: DigReceiptRow;
  first: boolean;
  landed: boolean;
  onJoin?: () => void;
}) {
  const policy = useMotionPolicy();
  const scale = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!landed) {
      scale.setValue(0);
      opacity.setValue(0);
      return;
    }
    const anim = popIn(scale, opacity, policy);
    anim.start();
    return () => anim.stop();
  }, [landed, policy, scale, opacity]);
  const join = row.join && onJoin ? onJoin : undefined;
  return (
    <Animated.View
      style={{ opacity, transform: [{ scale }] }}
      accessibilityElementsHidden={!landed}
      testID={`tally-row-${row.id}`}
    >
      <LedgerRow
        first={first}
        mark={receiptRowMark(row)}
        title={row.title}
        sub={row.sub}
        value={row.value}
        valueNode={tallyValue(row)}
        onPress={join}
        pressLabel={join ? `${row.title}, +${row.tickles ?? 0}. Truffles are for herds. Find yours` : undefined}
        pressHint={join ? "Opens Friends, where herds are found and joined" : undefined}
      />
    </Animated.View>
  );
}

/** The tally's bag beat: the bag, the finds dropping onto their tiles, the
 *  words. `landed` is the beat's turn (a stagger after the last row); the
 *  tiles then drop one by one, or all at once when hurried. The whole block
 *  is one accessibility element reading the receipt's satchel sentence. */
function SatchelDrop({
  roll,
  line,
  landed,
  hurried,
}: {
  roll: SatchelReceiptRoll;
  line: string | null;
  landed: boolean;
  hurried: boolean;
}) {
  const policy = useMotionPolicy();
  const scale = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!landed) {
      scale.setValue(0);
      opacity.setValue(0);
      return;
    }
    const anim = popIn(scale, opacity, policy);
    anim.start();
    return () => anim.stop();
  }, [landed, policy, scale, opacity]);

  const tiles = [
    ...roll.found.map((id) => ({ id, ghost: false })),
    ...roll.lost.map((id) => ({ id, ghost: true })),
  ];
  // How many tiles have dropped: all of them under Reduce Motion or a hurry,
  // else one more every FIND_DROP_MS once the bag has landed.
  const [dropped, setDropped] = useState(0);
  const all = policy.reduceMotion || hurried ? tiles.length : dropped;
  useEffect(() => {
    if (!landed || policy.reduceMotion || hurried || dropped >= tiles.length) return;
    const id = setTimeout(() => setDropped((n) => Math.min(tiles.length, n + 1)), FIND_DROP_MS);
    return () => clearTimeout(id);
  }, [landed, policy.reduceMotion, hurried, dropped, tiles.length]);

  const copy = tiles.length === 0 ? EMPTY_BAG_COPY : satchelReceiptCopy(roll);
  return (
    <Animated.View
      style={[styles.bagWrap, { opacity, transform: [{ scale }] }]}
      accessibilityElementsHidden={!landed}
      importantForAccessibility={landed ? "auto" : "no-hide-descendants"}
      testID="dig-satchel"
    >
      <Sticker
        color="paper"
        pad
        accessibilityRole="text"
        accessibilityLabel={line ?? `${copy.kicker}: ${copy.line}`}
        style={styles.bag}
      >
        <Glyph name="digBag" size={BAG_ART} />
        <View style={styles.bagWords}>
          <KickerPill star={false}>{copy.kicker}</KickerPill>
          <View
            style={styles.bagTiles}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            {tiles.map((t, i) => (
              <FindDrop key={`${t.id}:${i}`} id={t.id} ghost={t.ghost} dropped={i < all} />
            ))}
          </View>
          <Hand tone="secondary" testID="dig-satchel-line">
            {copy.line}
          </Hand>
        </View>
      </Sticker>
    </Animated.View>
  );
}

/** One find dropping onto its tile (the popIn recipe; under Reduce Motion it
 *  is simply there). An undropped tile keeps its square so the row never
 *  grows tile by tile. */
function FindDrop({ id, ghost, dropped }: { id: SatchelFindId; ghost: boolean; dropped: boolean }) {
  const policy = useMotionPolicy();
  const scale = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!dropped) {
      scale.setValue(0);
      opacity.setValue(0);
      return;
    }
    const anim = popIn(scale, opacity, policy);
    anim.start();
    return () => anim.stop();
  }, [dropped, policy, scale, opacity]);
  return (
    <Animated.View
      style={{ opacity, transform: [{ scale }] }}
      testID={`dig-satchel-${ghost ? "lost" : "find"}-${id}`}
    >
      <FindTile id={id} ghost={ghost} />
    </Animated.View>
  );
}

/** The tally's count so far: the tickles of every landed row. */
function landedTotal(rows: readonly DigReceiptRow[], landed: number): number {
  let n = 0;
  for (let i = 0; i < landed && i < rows.length; i++) n += rows[i].tickles ?? 0;
  return n;
}

/** The tally's body — the hand line, the before → now count, the ledger and
 *  the foot — and its clock. Keyed on the sheet's visibility by its parent so
 *  every opening starts from nothing landed; a tap anywhere hurries it. */
function TallyBody({
  receipt,
  onJoin,
}: {
  receipt: DigReceipt;
  onJoin?: () => void;
}) {
  const woke = receipt.kind === "woke";
  const policy = useMotionPolicy();
  const rows = receipt.rows;
  const before = receipt.tickledBefore;

  // ── landing: rows land one by one, then the bag; under Reduce Motion all
  // are present. The bag is one more slot after the rows — a slot that
  // appears when the server's receipt names the roll, which may be after
  // every row has landed: the effect re-arms on `slots` and lands it then.
  // The bag beat shows whenever the server's receipt has landed: with the
  // roll it names, or — when it names none — with the empty bag saying so.
  const roll = receipt.satchel ?? (receipt.satchelKnown ? EMPTY_ROLL : null);
  const slots = rows.length + (roll ? 1 : 0);
  const [landed, setLanded] = useState(() => (policy.reduceMotion ? rows.length : 0));
  useEffect(() => {
    if (policy.reduceMotion || landed >= slots) return;
    const id = setTimeout(
      () => setLanded((n) => Math.min(slots, n + 1)),
      landed === 0 ? FIRST_ROW_MS : ROW_STAGGER_MS,
    );
    return () => clearTimeout(id);
  }, [landed, slots, policy.reduceMotion]);
  const bagLanded = policy.reduceMotion ? roll != null : landed > rows.length;

  // ── the count: rolls toward the landed total; the server may re-aim it ───
  // The number reads `before + landed` when the count is known and the dig's
  // own `+landed` when it is not (the server's receipt fills `before` in).
  const target = landedTotal(rows, landed);
  const [rolled, setRolled] = useState(() => (policy.reduceMotion ? target : 0));
  const shown = policy.reduceMotion ? target : rolled;
  useEffect(() => {
    if (policy.reduceMotion || rolled === target) return;
    const id = setTimeout(() => {
      setRolled((d) => {
        const diff = target - d;
        if (diff === 0) return d;
        const step = Math.sign(diff) * Math.max(1, Math.ceil(Math.abs(diff) / COUNT_ROLL_DIVISOR));
        return d + step;
      });
    }, COUNT_TICK_MS);
    return () => clearTimeout(id);
  }, [rolled, target, policy.reduceMotion]);

  // Hurried: every row lands, the bag lands, every find drops, the count
  // settles. A bag the server names AFTER a hurry still lands on its own
  // beat (`slots` grows; the landing effect re-arms) and drops all at once.
  const [hurried, setHurried] = useState(false);
  const hurry = useCallback(() => {
    setLanded(slots);
    setRolled(landedTotal(rows, rows.length));
    setHurried(true);
  }, [rows, slots]);

  // Settled: every slot down (under Reduce Motion they all are) and the count
  // at its target — the hurry target goes quiet.
  const settled = (policy.reduceMotion || landed >= slots) && shown === target;
  const total = receipt.ticklesTotal;
  // A dig that tickled nothing is not a celebration: the count sticker takes
  // the woke sheet's quiet cream instead of the sun, and the foot's +0 is
  // written in mute, never in the accent that reads as an alarm.
  const paid = total > 0;
  const nowLabel = before == null ? `+${shown}` : `${before + shown}`;
  const countLabel =
    before == null
      ? `${total} tickles this dig`
      : `${before} before, ${before + total} tickled now`;

  return (
    // The hurry is a sighted shortcut (a touch anywhere lands every row), so
    // the body is NOT an accessibility element: VoiceOver reads what the
    // tally says, piece by piece (the count line, the before → now count,
    // each row as it lands, the dig's foot, the herd line, the bag). As one
    // disabled button labelled "The tally" it said none of it (after/095).
    // Every label already states the final figures, so a screen reader has
    // nothing to hurry.
    <Pressable
      onPress={hurry}
      disabled={settled}
      accessible={false}
      testID="dig-tally"
      style={styles.body}
    >
      <Hand tone="secondary">{receipt.countLine}</Hand>
      {receipt.wokeLine ? <Hand tone="secondary">{receipt.wokeLine}</Hand> : null}
      <Sticker
        color={woke || !paid ? "cream2" : "sun"}
        pad
        accessibilityRole="text"
        accessibilityLabel={countLabel}
        style={styles.count}
      >
        {before == null ? (
          <View style={styles.countCell}>
            <T role="hero" style={styles.countNum}>
              {nowLabel}
            </T>
            <KickerPill star={false}>this dig</KickerPill>
          </View>
        ) : (
          <>
            <View style={styles.countCell}>
              <T role="hero" style={styles.countNum}>
                {before}
              </T>
              <KickerPill star={false}>before</KickerPill>
            </View>
            <Icon name="arrowRight" size={ARROW} color={WHIMSY.ink} />
            <View style={styles.countCell}>
              <T role="hero" style={styles.countNum}>
                {nowLabel}
              </T>
              <KickerPill star={false}>tickled now</KickerPill>
            </View>
          </>
        )}
      </Sticker>
      <Ledger>
        {rows.map((row, i) => (
          <TallyRow key={row.id} row={row} first={i === 0} landed={i < landed} onJoin={onJoin} />
        ))}
      </Ledger>
      <View style={styles.foot} accessibilityRole="text" accessibilityLabel={`the dig, +${total}`}>
        <T role="body">the dig</T>
        <T role="sectionTitle" tone={paid ? "accent" : "secondary"}>
          +{total}
        </T>
      </View>
      {receipt.herdLine ? (
        <Hand tone={receipt.gt.length > 0 ? "accent" : "secondary"} testID="dig-herd-line">
          {receipt.herdLine}
        </Hand>
      ) : null}
      {roll ? (
        <SatchelDrop roll={roll} line={receipt.satchelLine ?? null} landed={bagLanded} hurried={hurried} />
      ) : null}
    </Pressable>
  );
}

export function DigReceiptSheet({
  visible,
  receipt,
  onPrimary,
  onSecondary,
  onJoin,
  onClose,
  onDismiss,
  animationType,
}: {
  visible: boolean;
  receipt: DigReceipt;
  onPrimary: () => void;
  /** "share the dig ›" — omit to hide the secondary. */
  onSecondary?: () => void;
  /** The uncrewed join line's destination. */
  onJoin?: () => void;
  onClose: () => void;
  /**
   * The sheet's native Modal has finished dismissing. This sheet is presented
   * FROM the dig's own full-screen Modal, and iOS dismisses the topmost
   * presented controller first — so a host that closes the dig while the
   * sheet is still up dismisses the SHEET and strands the dig's controller,
   * invisible over the whole app (2026-09-20). The host hides the sheet
   * first and closes the dig from here.
   */
  onDismiss?: () => void;
  animationType?: "slide" | "none";
}) {
  const farm = useContext(FarmDigContext);
  const display = farm && receipt.kind === "woke"
    ? {
        ...receipt,
        kicker: "the truffle patch",
        title: "The ground gave way",
        countLine: "Tied finds are yours. Any loose finds were lost.",
        wokeLine: receipt.meter ? `Ground pressure reached ${receipt.meter.attention}.` : undefined,
        nextTimeLine: "Tie off before the ground gives way next time.",
        rows: receipt.rows.map((row) => row.lost && row.value === "his"
          ? { ...row, sub: "Returns gilded when the patch next opens", value: "lost" }
          : row),
      }
    : receipt;
  return (
    <LedgerSheet
      visible={visible}
      onClose={onClose}
      onDismiss={onDismiss}
      animationType={animationType}
      // A close is a "Close"; the gold button below is the named way back.
      closeLabel="Close"
      kicker={display.kicker}
      title={display.title}
    >
      {/* Keyed on visibility: every opening is a fresh tally. */}
      <TallyBody key={visible ? "open" : "shut"} receipt={display} onJoin={onJoin} />
      {display.nextTimeLine ? <Hand tone="accent">{display.nextTimeLine}</Hand> : null}
      <Button
        variant="gold"
        size="md"
        full
        onPress={onPrimary}
        accessibilityLabel={receipt.primary}
        accessibilityHint="Closes the receipt"
      >
        {receipt.primary}
      </Button>
      {receipt.joinLine && onJoin ? (
        <Button
          variant="handLink"
          size="sm"
          onPress={onJoin}
          style={styles.secondary}
          accessibilityLabel="Truffles are for herds. Find yours"
          accessibilityHint="Opens Friends, where herds are found and joined"
        >
          {receipt.joinLine}
        </Button>
      ) : receipt.secondary && onSecondary ? (
        <Button
          variant="handLink"
          size="sm"
          onPress={onSecondary}
          style={styles.secondary}
          accessibilityLabel="Share the dig"
          accessibilityHint="Opens the share sheet"
        >
          {receipt.secondary}
        </Button>
      ) : null}
    </LedgerSheet>
  );
}

// ── How it works ────────────────────────────────────────────────────────────
// The whole game on one ledger: three verbs, three layers, the tie, the wake,
// and what he can and cannot eat. Opens from the sign, and once by itself on
// a player's first Snout Deep dig.

export const HELP_ROWS: readonly { mark: "sniff" | "rub" | "shove" | "meter" | "layers" | "tie" | "wake" | "things"; title: string; sub: string; value?: string }[] = [
  { mark: "sniff", title: "Sniff", sub: "marks a tile with how many finds touch it. moves no mud. five free on every board; past that he starts to notice", value: "quietest" },
  { mark: "rub", title: "Rub", sub: "clears a little on a tile and half on its neighbours. a half-cleared tile shows the shape underneath", value: "quiet" },
  { mark: "shove", title: "Shove", sub: "clears a tile and half the four around it. holding any tile shoves. fast, and he hears it", value: "loud" },
  { mark: "meter", title: "How deep he sleeps", sub: "the bar under his face is every action you have taken on this board. each card's +N is its step along it. the darker stretch is where he might wake: short of it he sleeps through anything, at the far end he is certainly up. dig deeper and he settles again", value: "the meter" },
  { mark: "layers", title: "Three layers", sub: "topsoil · the mud · the root. deeper is richer, relics and Barn pieces live at the root, and he sleeps lighter", value: "deeper" },
  { mark: "tie", title: "Tie it off", sub: "banks the loose truffle and everything loose in the pouch, and ends the dig. Dig deeper banks the truffle only: the pouch rides down with you", value: "bank" },
  { mark: "wake", title: "If he wakes", sub: "he takes the loose truffle, which comes back gilded next Feeding, and the whole loose pouch, every layer's worth. nothing tied is ever touched", value: "his" },
  { mark: "things", title: "The pouch", sub: "booms, acorns, tea, charms and the like are loose until you tie it off. keepsakes, furnishings, relics and bows are yours the moment they surface", value: "loose" },
];

function HelpMark({ mark, farm }: { mark: (typeof HELP_ROWS)[number]["mark"]; farm: boolean }) {
  if (mark === "sniff") return <MarkDisc tone="paper"><Snout size={MARK_ART} /></MarkDisc>;
  if (mark === "rub") return <MarkDisc tone="paper"><Trotter size={MARK_ART} /></MarkDisc>;
  if (mark === "shove") return <MarkDisc tone="sun"><Shovel size={MARK_ART} /></MarkDisc>;
  if (mark === "meter") return <MarkDisc tone="sun">{farm ? <Glyph name="truffle" size={MARK_ART} /> : <Hungerer state="stirring" size={MARK_ART} />}</MarkDisc>;
  if (mark === "layers") return <MarkDisc tone="sage"><Icon name="chevronDown" size={MARK_ART} color={WHIMSY.ink} /></MarkDisc>;
  if (mark === "tie") return <MarkDisc tone="sage"><Icon name="check" size={MARK_ART} color={WHIMSY.ink} /></MarkDisc>;
  if (mark === "wake") return <MarkDisc tone="rose">{farm ? <Glyph name="bell" size={MARK_ART} /> : <Hungerer state="awake" size={MARK_ART} />}</MarkDisc>;
  return <MarkDisc tone="lilac"><FindMark kind="boom" size={MARK_ART} /></MarkDisc>;
}

/** The ledger a dig under `rules` reads: the meter's row belongs to rules 2,
 *  where there is a meter to explain. */
const FARM_HELP: Partial<Record<(typeof HELP_ROWS)[number]["mark"], { title?: string; sub: string; value?: string }>> = {
  sniff: { sub: "Check how many finds touch a tile without moving mud. The first five sniffs per board are free." },
  shove: { sub: "Clear a tile and half the four around it. Hold any tile to shove. Shoving raises the risk of a cave-in." },
  meter: { title: "Watch the ground", sub: "Each action raises the meter. Within the dark band, the ground can give way. At the far end it always does. Digging deeper resets the meter." },
  layers: { sub: "Topsoil, mud and roots. Deeper layers hold rarer finds, but the ground gives way more easily." },
  wake: { title: "If the ground gives way", sub: "Loose finds are lost across all layers. The loose truffle returns gilded when the patch next opens. Tied finds stay yours.", value: "loose" },
};

export function helpRows(rules: 1 | 2, farm = false): typeof HELP_ROWS {
  const rows = rules === 2 ? HELP_ROWS : HELP_ROWS.filter((r) => r.mark !== "meter");
  return farm ? rows.map((row) => ({ ...row, ...FARM_HELP[row.mark] })) : rows;
}

export function SnoutDeepHelpSheet({
  visible,
  onClose,
  rules = 2,
}: {
  visible: boolean;
  onClose: () => void;
  /** Which dig this explains — rules 1 has no meter to name. */
  rules?: 1 | 2;
}) {
  const farm = useContext(FarmDigContext);
  return (
    <LedgerSheet visible={visible} onClose={onClose} closeLabel="Close" kicker="how it works" title="Snout Deep">
      <Hand tone="secondary">{farm ? "Sniff, rub and dig deeper. Tie off your finds before the ground gives way." : "sniff to know, rub to take, dig as deep as you dare. tie off before he wakes."}</Hand>
      <Ledger>
        {helpRows(rules, farm).map((row, i) => (
          <LedgerRow key={row.mark} first={i === 0} mark={<HelpMark mark={row.mark} farm={farm} />} title={row.title} sub={row.sub} value={row.value} />
        ))}
      </Ledger>
      <Button variant="gold" size="md" full onPress={onClose} accessibilityLabel="Got it" accessibilityHint="Closes the explanation and returns to the patch">
        Got it
      </Button>
    </LedgerSheet>
  );
}

const styles = StyleSheet.create({
  // The sheet's inset: sides and bottom; the top is the close rail's row.
  sheet: {
    paddingHorizontal: SPACE.xl,
    paddingBottom: SPACE.xl,
  },
  heading: { gap: SPACE.xxs },
  // The body between two solid rules, the primary a card-pad under it.
  ledger: {
    marginTop: SPACE.md,
    marginBottom: SPACE.sm,
    borderTopWidth: BORDER.ink,
    borderBottomWidth: BORDER.ink,
    borderColor: UI_COLORS.border,
  },
  // The 3-column grid: disc · words · value; a dashed hairline on the top of
  // every row but the first.
  row: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: SPACE.sm,
    paddingVertical: SPACE.sm,
  },
  // The colour goes on every side (`borderColor`): iOS never draws a dashed
  // border coloured on one side only, so the old `borderTopColor` rule was
  // invisible on device.
  rowRule: {
    borderTopWidth: BORDER.hair,
    borderColor: UI_COLORS.uiMuted,
    borderStyle: "dashed",
  },
  disc: {
    width: MARK_DISC,
    height: MARK_DISC,
    borderRadius: RADII.pill,
    borderWidth: BORDER.thin,
    borderColor: UI_COLORS.border,
    alignItems: "center",
    justifyContent: "center",
  },
  words: { flex: 1, minWidth: 0 },
  value: { maxWidth: VALUE_MAX_W, flexShrink: 1, fontVariant: ["tabular-nums"] },
  secondary: { alignSelf: "flex-start", marginTop: SPACE.xs },
  // The tally's body — the hand line, the count, the ledger, the foot — is
  // one press target: a tap anywhere hurries it.
  body: { gap: SPACE.xs, marginBottom: SPACE.card },
  // Before → now: two numerals across the sticker with the arrow between.
  count: {
    marginTop: SPACE.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
  },
  countCell: { flex: 1, minWidth: 0, alignItems: "center" },
  countNum: { textAlign: "center", fontVariant: ["tabular-nums"] },
  // "the dig · +67", on the baseline under the ledger's bottom rule.
  foot: { flexDirection: "row", flexWrap: "wrap", columnGap: SPACE.sm, alignItems: "baseline", justifyContent: "space-between" },
  // The bag beat under the foot: the bag glyph beside a column of kicker,
  // tiles and the hand line. A row-gap above so it reads as its own beat.
  bagWrap: { marginTop: SPACE.md },
  bag: { flexDirection: "row", alignItems: "flex-start", columnGap: SPACE.md },
  bagWords: { flex: 1, minWidth: 0, gap: SPACE.xs },
  bagTiles: { flexDirection: "row", flexWrap: "wrap", gap: SPACE.sm },
});
