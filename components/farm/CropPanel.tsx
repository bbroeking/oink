import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Animated, PanResponder, StyleSheet, View } from "react-native";
import { Body, BodySm, Button, CardTitle, Glyph, HandLg, Label, Sticker, T } from "@/components/ui";
import { MOTION_SPRING, RADII, SPACE, TAP_MIN, WHIMSY } from "@/constants/theme";
import { useMotionPolicy } from "@/hooks/useMotionPolicy";
import type { Beat, Crop } from "@/utils/farm/model";
import { farmClock, ticklesToFinish } from "@/utils/farm/picnic";
import {
	bedStage, CROP_NAMES, cropPlan, harvestPull, rhythmStep, RHYTHMS, swipeDirection, timeLeft,
} from "@/utils/farm/rules";
import { FarmArt, PRODUCE } from "./FarmArt";
import { FarmChoice, farmStyles as shared, type PanelProps } from "./FarmControls";

type Props = PanelProps & {
	crop: Crop; now: number; onDrag: (active: boolean) => void; openBed: (crop: Crop) => void; close: () => void;
};
const ARROWS = { left: "←", right: "→", up: "↑", down: "↓" } as const;
const TAP_PULL = { left: [-44, 0], right: [44, 0], up: [0, -36], down: [0, 36] } as const;

function lateCrop(tickles: number) {
	return `This crop needs at least ${tickles} ${tickles === 1 ? "tickle" : "tickles"} to ripen before the season ends.`;
}

export function CropPanel(props: Props) {
	const { farm, crop, now } = props;
	const stage = bedStage(farm, crop, now);
	const bed = farm.beds[crop];
	if (stage === "locked") {
		return (
			<View style={shared.center}>
				<FarmArt name="moonberry" size={110} />
				<CardTitle align="center">The roots are asleep</CardTitle>
				<Body align="center">Pick your first Clover to wake the Moonberry bed. Its roots stay here after every harvest.</Body>
				<Button full testID="farm-other-bed" onPress={() => props.openBed("clover")}>Harvest Clover</Button>
			</View>
		);
	}
	if (!bed) return <Plant {...props} />;
	const { amount } = cropPlan(farm, crop, bed.composted);
	if (stage === "ready") return <Harvest {...props} amount={amount} />;
	const other = crop === "clover" ? "moonberry" : "clover";
	const otherStage = bedStage(farm, other, now);
	const tickles = ticklesToFinish(farm, Date.parse(bed.ready_at));
	const wait = timeLeft(Date.parse(bed.ready_at) - now);
	return (
		<View style={shared.center}>
			<FarmArt name="sprouts" size={76} />
			<CardTitle align="center">{tickles ? lateCrop(tickles)
				: `Pick ${amount} ${PRODUCE[crop]} ${farmClock(bed.ready_at, now, farm.season_ends_at)}`}</CardTitle>
			<HandLg align="center">{`${wait} ${tickles ? "of growth left" : "until harvest"}${bed.composted ? " · With Compost" : ""}`}</HandLg>
			<BodySm align="center">Each tickle takes 10 minutes off every growing bed.{!tickles && " Your crops will wait for you."}</BodySm>
			{(otherStage === "ready" || otherStage === "empty") && (
				<Button full testID="farm-other-bed" variant="lilac" onPress={() => props.openBed(other)}>
					{otherStage === "ready" ? `Harvest ${CROP_NAMES[other]}` : other === "clover" ? "Plant Clover too" : "Tend Moonberry too"}
				</Button>
			)}
			<Button full testID="farm-return-home" onPress={props.close}>Back to the farm</Button>
		</View>
	);
}

function Plant({ farm, crop, now, busy, submit }: Props) {
	const [boost, setBoost] = useState(false);
	const compost = boost && farm.stock.compost > 0;
	const { minutes, amount } = cropPlan(farm, crop, compost);
	const tickles = ticklesToFinish(farm, now + minutes * 60_000);
	const clover = crop === "clover";
	const verb = clover ? "Plant" : "Tend";
	return (
		<View style={shared.block}>
			<View style={shared.row}>
				<FarmArt name={clover ? "seeds" : "moonberry"} size={68} />
				<View style={shared.flex}>
					<CardTitle>{`${amount} ${PRODUCE[crop]} in ${timeLeft(minutes * 60_000)}`}</CardTitle>
					<BodySm>{clover ? "Costs 1 Seed. Each harvest gives one back." : "These roots grow back. No seed needed."}</BodySm>
				</View>
			</View>
			<FarmChoice
				selected={compost}
				onPress={() => setBoost(!boost)}
				disabled={busy || farm.stock.compost < 1}
				testID="farm-compost"
			>
				{farm.stock.compost ? "Use 1 Compost" : "No Compost in stock"}
			</FarmChoice>
			<BodySm align="center">Compost saves 2 hours and adds {clover ? "1 Lunch" : "1 Moonberry"}.</BodySm>
			{tickles > 0 && <BodySm align="center">{lateCrop(tickles)}</BodySm>}
			<Button
				full
				disabled={busy || (clover && farm.stock.seeds < 1)}
				testID="farm-plant"
				onPress={() => void submit({ action: "plant", crop, compost })}
			>
				{`${verb} ${CROP_NAMES[crop]}`}
			</Button>
		</View>
	);
}

function Harvest({ crop, amount, busy, submit, onDrag, farm }: Props & { amount: number }) {
	const [beats, setBeats] = useState<Beat[]>([]);
	const [offset] = useState(() => new Animated.ValueXY());
	const { reduceMotion } = useMotionPolicy();
	const phrase = RHYTHMS[crop];
	// Moonberries pull less and settle more slowly. There is no timing penalty.
	const settle = useCallback(() => {
		if (reduceMotion) return;
		Animated.spring(offset, {
			toValue: { x: 0, y: 0 }, useNativeDriver: true,
			...(crop === "clover" ? MOTION_SPRING.tap : { ...MOTION_SPRING.settle, mass: 1.6 }),
		}).start();
	}, [crop, offset, reduceMotion]);
	useEffect(() => {
		if (reduceMotion) offset.setValue({ x: 0, y: 0 });
		return () => offset.stopAnimation();
	}, [offset, reduceMotion]);
	const gather = useCallback(async (input: Beat[]) => {
		const done = await submit({ action: "harvest", crop, beats: input });
		if (!done) setBeats([]);
	}, [crop, submit]);
	const step = useCallback((beat: Beat) => {
		if (busy || beats.length >= phrase.length) return;
		const next = [...beats, beat];
		setBeats(next);
		const verdict = rhythmStep(crop, next);
		if (verdict === "complete" || verdict === "miss") void gather(next);
	}, [beats, busy, crop, gather, phrase.length]);

	// Capture swipes only over the crop. The rest of the sheet can always scroll.
	const pan = useMemo(() => PanResponder.create({
		onStartShouldSetPanResponder: () => !busy,
		onMoveShouldSetPanResponder: () => !busy,
		onPanResponderGrant: () => onDrag(true),
		onPanResponderMove: (_, gesture) => {
			if (!reduceMotion) offset.setValue(harvestPull(crop, gesture.dx, gesture.dy));
		},
		onPanResponderRelease: (_, gesture) => {
			onDrag(false);
			settle();
			const direction = swipeDirection(gesture.dx, gesture.dy);
			if (direction) step(direction);
		},
		onPanResponderTerminationRequest: () => false,
		onPanResponderTerminate: () => { onDrag(false); settle(); },
	}), [busy, crop, offset, onDrag, reduceMotion, settle, step]);
	useEffect(() => () => onDrag(false), [onDrag]);

	return (
		<View style={shared.block}>
			<Body align="center">
				Swipe over the crop or tap the arrows in order for {crop === "clover" ? "1 extra Lunch" : "1 extra Moonberry"}. A miss still gathers the crop.
			</Body>
			<View style={styles.pad} {...pan.panHandlers} testID="farm-swipe-pad">
				<Animated.View pointerEvents="none" style={{ transform: offset.getTranslateTransform() }}>
					<FarmArt name={crop} size={128} />
				</Animated.View>
				<HandLg accessibilityLiveRegion="polite" align="center">
					{busy ? "Gathering…" : `Step ${Math.min(phrase.length, beats.length + 1)} of ${phrase.length} · ${phrase[beats.length] ?? "done"}`}
				</HandLg>
			</View>
			<View style={styles.keys}>
				{phrase.map((beat, i) => (
					<Sticker
						key={beat}
						testID={`farm-beat-${i}`}
						onPress={() => {
							const [x, y] = TAP_PULL[beat];
							if (!reduceMotion) offset.setValue(harvestPull(crop, x, y));
							settle();
							step(beat);
						}}
						disabled={busy || i < beats.length}
						accessibilityRole="button"
						accessibilityLabel={`Step ${i + 1}, ${beat}`}
						accessibilityState={{ selected: i === beats.length }}
						color={i === beats.length ? "sun" : i < beats.length ? "sage" : "paper"}
						radius={RADII.md}
						shadow="sm"
						style={styles.beat}
					>
						{i < beats.length ? <Glyph name="check" size={20} /> : <T role="handDisplay">{ARROWS[beat]}</T>}
						<Label>{beat}</Label>
					</Sticker>
				))}
			</View>
			<Button testID="farm-gather" full disabled={busy} onPress={() => void gather([])}>
				{`Gather ${amount} ${PRODUCE[crop]} now`}
			</Button>
			<BodySm tone="secondary" align="center">
				{farm.harvests_today < 6 ? "This harvest earns 3 pass XP." : "You’ve earned all 18 harvest XP today."}
				{crop === "clover" ? " You’ll get 1 Seed back." : ""}
			</BodySm>
		</View>
	);
}

const styles = StyleSheet.create({
	pad: { backgroundColor: WHIMSY.sage, borderRadius: RADII.xl, padding: SPACE.sm, alignItems: "center" },
	keys: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: SPACE.sm },
	beat: {
		flexGrow: 1, minWidth: TAP_MIN, minHeight: TAP_MIN, alignItems: "center", justifyContent: "center",
		paddingHorizontal: SPACE.sm, paddingVertical: SPACE.xs,
	},
});
