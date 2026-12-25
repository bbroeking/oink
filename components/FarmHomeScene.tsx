import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Image, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import {
	CardTitle, Glyph, Label, Sticker, Tape, releasePopupThenNavigate, usePopupSlot,
} from "@/components/ui";
import { Season3TransitionModal } from "@/components/Season3TransitionModal";
import { BarnStructure, BARN_STRUCTURE_SIZE } from "@/components/BarnStructure";
import { MOUND_W } from "@/components/BuriedMound";
import { POPUP_PRIORITIES } from "@/constants/popupPriorities";
import { ART_SIZE, CHROME_TYPE_CAP, MOTION_SPRING, PAGE_PAD, RADII, SPACE, TAP_MIN, TILT } from "@/constants/theme";
import type { FarmController } from "@/hooks/useFarm";
import { useMotionPolicy } from "@/hooks/useMotionPolicy";
import { useSeason3Opening } from "@/hooks/useSeason3Opening";
import { CROPS, type Crop, type Farm } from "@/utils/farm/model";
import { guestName } from "@/utils/farm/picnic";
import { basketAt, bedStage, CROP_NAMES, farmTime, timeLeft } from "@/utils/farm/rules";
import { FarmArt, FARMYARD, FarmResidents, type FarmPicture } from "./farm/FarmArt";
import { type Page } from "./farm/FarmControls";
import { FarmSheet } from "./farm/FarmSheet";
import { FairGuest } from "./farm/FairGuest";
import { PicnicSign } from "./farm/Picnic";

const SOIL = require("../assets/images/farm/bed.png");
const BED_X = { clover: 0.18, moonberry: 0.495 } as const;

interface Props {
	userId: string;
	controller: FarmController;
	focused: boolean;
	pig: ReactNode;
	overlay?: ReactNode;
	enterBarn?: () => void;
	equippedScenery?: boolean;
	buriedTruffle?: boolean;
}

export function FarmHomeScene(props: Props) {
	return props.controller.farm
		? <LiveFarm key={props.userId} {...props} farm={props.controller.farm} />
		: null;
}

// Paint and hit areas use the same measured yard. The tab bar, safe insets,
// and the dimensions of an equipped hat never enter the crop coordinates.
function LiveFarm({ userId, controller, focused, farm, pig, overlay, enterBarn, equippedScenery, buriedTruffle }: Props & { farm: Farm }) {
	const window = useWindowDimensions();
	const [size, setSize] = useState({ width: window.width, height: window.height });
	const [page, go] = useState<Page | null>(null);
	const slot = usePopupSlot("farmSheet", !!page && focused, POPUP_PRIORITIES.farmSheet);
	const opening = useSeason3Opening(userId, focused);
	const [clock, setClock] = useState(Date.now);
	useEffect(() => {
		if (!focused) return;
		const timer = setInterval(() => setClock(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [focused]);
	const now = farmTime(farm, controller.receivedAt, clock);
	const w = size.width;
	const h = size.height;
	const plate = Math.max(h, Math.min(h * 1.08, w * 1844 / 853));
	const ground = h * 0.68;
	const picture = Math.min(w * 0.302, h * 0.19);
	// On the SE the Barn shortcut's raised label shares the bottom of the
	// third bed. Pin the tags to the soil instead of moving the hit targets.
	const tagLift = Math.min(picture * 0.24, Math.max(0, picture * 0.28 + 174 - (h - ground)));
	const pigSize = Math.min(w * 0.55, h * 0.32);
	const ready = basketAt(farm, now);
	const guestSize = Math.min(w * 0.18, h * 0.125);
	const guest = farm.guestbook?.last;
	const close = () => { slot.release(); go(null); };
	const pass = () => releasePopupThenNavigate({
		release: slot.release, clear: () => go(null), navigate: () => router.push({ pathname: "/(tabs)/season", params: { panel: "pass" } }),
	});

	return (
		<View
			testID="farm-home"
			style={styles.root}
			pointerEvents="box-none"
			onLayout={({ nativeEvent: { layout } }) => {
				if (layout.width > 0 && layout.height > 0 && (w !== layout.width || h !== layout.height)) {
					setSize({ width: layout.width, height: layout.height });
				}
			}}
		>
			{equippedScenery ? (
				<View pointerEvents="none" style={StyleSheet.absoluteFill}>
					{CROPS.map((crop) => (
						<Image
							key={crop} testID={`farm-soil-${crop}`} source={SOIL} accessible={false} resizeMode="contain"
							style={{ position: "absolute", width: picture * 1.12, height: picture,
								left: w * BED_X[crop] - picture * 0.56, top: ground - picture * 0.5 }}
						/>
					))}
				</View>
			) : (
				<Image testID="farm-painting" source={FARMYARD} accessible={false} resizeMode="stretch"
					style={{ position: "absolute", width: w, height: plate, top: ground - plate * 0.68 }} />
			)}
			{overlay}
			{enterBarn && (equippedScenery ? (
				<BarnStructure
					state="closed" onPress={enterBarn} testID="farm-barn-door"
					style={{
						position: "absolute", left: w * 0.39 - BARN_STRUCTURE_SIZE.width / 2,
						top: h * 0.251 - BARN_STRUCTURE_SIZE.height / 2,
						transform: [{ scale: Math.min(w * 0.44, h * 0.241) / BARN_STRUCTURE_SIZE.width }],
					}}
				/>
			) : (
				<Pressable
					onPress={enterBarn}
					testID="farm-barn-door"
					accessibilityRole="button"
					accessibilityLabel="Enter the Barn"
					style={{ position: "absolute", left: w * 0.2, top: h * 0.22, width: w * 0.4, height: h * 0.14 }}
				/>
			))}
			<FarmResidents farm={farm} w={w} h={h} />
			{guest && <Pressable onPress={() => go(guest)} testID={`farm-guest-${guest}`} accessibilityRole="button"
				accessibilityLabel={`Read ${guestName(guest)}’s notes`} style={{ position: "absolute",
				left: w * 0.1 - guestSize / 2, top: h * (h < 690 ? 0.47 : 0.435) - guestSize / 2 }}>
				<FairGuest guest={guest} size={guestSize} />
			</Pressable>}
			<View
				pointerEvents="box-none"
				style={[styles.pig, {
					left: w * 0.376 - ART_SIZE.stage / 2,
					top: h * 0.466 - ART_SIZE.stage / 2,
					transform: [{ scale: pigSize / ART_SIZE.stage }],
				}]}
			>
				{pig}
			</View>
			<GrowthHint revision={controller.growthPulse} />
			{CROPS.map((crop) => (
				<Field
					key={crop} crop={crop} farm={farm} now={now} size={picture} tagLift={tagLift}
					growthPulse={controller.growthPulse}
					x={w * BED_X[crop]} y={ground} open={() => go(crop)}
				/>
			))}
			<Plot
				testID="farm-basket"
				x={w * 0.807} y={ground} size={picture} tagLift={tagLift}
				picture="basket" ready={ready > 0}
				accessibilityLabel={`Open welcome-back basket, ${ready} Compost`}
				label={ready ? (tagLift > 0 ? `+${ready}` : `+${ready} Compost`) : "Basket"}
				open={() => go("basket")}
			/>
			<View style={[
				farm.guestbook ? styles.guide : styles.bookAnchor,
				!!farm.guestbook && buriedTruffle && styles.besideMound,
				{ bottom: Math.min(34, h * 0.049) },
			]} pointerEvents="box-none">
				{farm.guestbook && <PicnicSign farm={farm} now={now} book={farm.guestbook} go={go} besideMound={buriedTruffle} />}
				<Sticker
					testID="farm-book"
					onPress={() => go("book")}
					accessibilityLabel="Farm book"
					accessibilityHint="Check your stock and plan work around the farm"
					accessibilityRole="button"
					color="paper"
					rotate={TILT.reveal}
					style={[styles.book, tagLift > 0 && styles.compactBook, !!farm.guestbook && styles.bookTab]}
					radius={RADII.md}
				>
					{!farm.guestbook && <Tape style={styles.tape} />}
					<Glyph name="clipboard" size={26} />
					{farm.guestbook ? <Label maxFontSizeMultiplier={CHROME_TYPE_CAP}>Book</Label>
						: <CardTitle maxFontSizeMultiplier={CHROME_TYPE_CAP}>Farm book</CardTitle>}
				</Sticker>
			</View>
			<FarmSheet
				controller={controller} farm={farm} page={page} go={go} now={now} close={close}
				visible={slot.visible} pass={pass}
				replay={() => { close(); opening.replay(); }}
			/>
			<Season3TransitionModal {...opening} />
		</View>
	);
}

function Field({ crop, farm, now, x, y, size, tagLift, open, growthPulse }: {
	crop: Crop; farm: Farm; now: number; x: number; y: number; size: number; tagLift: number; open: () => void;
	growthPulse: number;
}) {
	const stage = bedStage(farm, crop, now);
	const name = CROP_NAMES[crop];
	const time = timeLeft(Date.parse(farm.beds[crop]?.ready_at ?? farm.server_now) - now);
	const label = stage === "locked" ? "Locked" : stage === "ready" ? "Harvest"
		: stage === "growing" ? time : crop === "clover" ? "Plant" : "Tend";
	const hint = stage === "locked" ? "Harvest Clover to unlock" : stage === "growing" ? "until harvest" : "";
	return (
		<Plot
			x={x} y={y} size={size} tagLift={tagLift} open={open} label={label} ready={stage === "ready"}
			testID={`farm-${crop}`} accessibilityLabel={`${name}, ${label} ${hint}`.trim()}
			picture={stage === "ready" ? crop : stage === "growing" ? "sprouts" : undefined}
			growthPulse={growthPulse}
			locked={stage === "locked"}
		/>
	);
}

function Plot({ testID, x, y, size, tagLift, picture, ready, locked, label, accessibilityLabel, open, growthPulse }: {
	testID: string; x: number; y: number; size: number; tagLift: number; picture?: FarmPicture;
	growthPulse?: number;
	ready: boolean; locked?: boolean; label: string; accessibilityLabel: string; open: () => void;
}) {
	return (
		<Pressable
			testID={testID} onPress={open} accessibilityRole="button" accessibilityLabel={accessibilityLabel}
			style={{ position: "absolute", left: x - size / 2, top: y - size * 0.62, width: size, alignItems: "center" }}
		>
			{({ pressed }) => (
				<View pointerEvents="none" style={[styles.plot, pressed && styles.pressed]}>
					<View style={{ height: size * 0.9, alignItems: "center", justifyContent: "center" }}>
						{picture === "sprouts" ? <Sprouts size={size} revision={growthPulse ?? 0} />
							: picture ? <FarmArt name={picture} size={size} />
							: locked ? <Glyph name="lock" size={38} /> : <FarmArt name="seeds" size={32} />}
					</View>
					<Sticker color={ready ? "sun" : "paper"} shadow="sm" radius={RADII.sm} rotate={ready ? TILT.reveal : -TILT.card}
						style={[styles.tag, { top: -tagLift }]}>
						<Label maxFontSizeMultiplier={CHROME_TYPE_CAP} align="center">{label}</Label>
					</Sticker>
				</View>
			)}
		</Pressable>
	);
}

function Sprouts({ size, revision }: { size: number; revision: number }) {
	const { allowDecorativeMotion } = useMotionPolicy();
	// A new bed must not replay a tickle from the previous crop.
	const previous = useRef(revision);
	const [sway] = useState(() => new Animated.Value(0));
	useEffect(() => {
		const changed = previous.current !== revision;
		previous.current = revision;
		if (!allowDecorativeMotion || !changed) {
			sway.setValue(0);
			return;
		}
		sway.setValue(1);
		const settle = Animated.spring(sway, { ...MOTION_SPRING.overshoot, toValue: 0, useNativeDriver: true });
		settle.start();
		return () => settle.stop();
	}, [allowDecorativeMotion, revision, sway]);
	return (
		<Animated.View style={{ transformOrigin: "center bottom", transform: [
			{ rotate: sway.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "8deg"] }) },
		] }}>
			<FarmArt name="sprouts" size={size} />
		</Animated.View>
	);
}

function GrowthHint({ revision }: { revision: number }) {
	const { reduceMotion } = useMotionPolicy();
	const [opacity] = useState(() => new Animated.Value(0));
	useEffect(() => {
		if (!revision) return;
		opacity.setValue(1);
		const fade = Animated.timing(opacity, { toValue: 0, delay: 1100, duration: reduceMotion ? 0 : 300, useNativeDriver: true });
		fade.start();
		return () => fade.stop();
	}, [opacity, reduceMotion, revision]);
	if (!revision) return null;
	return (
		<Animated.View style={[styles.pulse, { opacity }]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
			<Sticker color="sage" shadow="sm" radius={RADII.md} style={styles.tag}>
				<Label>Growing faster!</Label>
			</Sticker>
		</Animated.View>
	);
}

const styles = StyleSheet.create({
	root: { ...StyleSheet.absoluteFill, overflow: "hidden" },
	pig: { position: "absolute", width: ART_SIZE.stage, height: ART_SIZE.stage, justifyContent: "center", alignItems: "center" },
	plot: { width: "100%", alignItems: "center" },
	tag: { paddingHorizontal: SPACE.sm, paddingVertical: SPACE.xs, alignItems: "center" },
	pressed: { transform: [{ scale: 0.95 }] },
	bookAnchor: { position: "absolute", left: "24%", right: "24%", alignItems: "center" },
	guide: { position: "absolute", left: "4%", right: 104, flexDirection: "row", alignItems: "center", gap: SPACE.md },
	besideMound: { left: PAGE_PAD, marginLeft: MOUND_W, paddingLeft: SPACE.md, right: 98, gap: SPACE.sm },
	bookTab: { flexDirection: "column", gap: 0, minWidth: TAP_MIN, paddingVertical: SPACE.xs, paddingHorizontal: SPACE.sm },
	book: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: SPACE.sm,
		paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm, minHeight: TAP_MIN },
	compactBook: { gap: SPACE.xs, paddingHorizontal: SPACE.sm },
	tape: { position: "absolute", top: -7, alignSelf: "center" },
	pulse: { position: "absolute", top: "36%", right: "10%" },
});
