import React, { useCallback, useEffect, useState } from "react";
import { Image, Platform, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useVideoPlayer, VideoView } from "expo-video";
import {
	AdaptiveModalScaffold, Body, BodySm, Button, HandLg, Kicker, PageTitle, Sticker,
} from "@/components/ui";
import { ART_SIZE, SPACE, WHIMSY } from "@/constants/theme";
import { useMotionPolicy } from "@/hooks/useMotionPolicy";
import type { season2Finale } from "@/utils/season2Finale";

const FILM = require("../assets/video/season3_farm_awakening.mp4");
const ROSIE = require("../assets/images/sprites/rosie/happy_2.png");
type Props = {
	visible: boolean;
	onDone: () => void;
	finale: ReturnType<typeof season2Finale>;
	receiptOnly?: boolean;
	pending?: boolean;
};

export function Season3TransitionModal({ visible, ...opening }: Props) {
	const { reduceMotion } = useMotionPolicy();
	return (
		<AdaptiveModalScaffold
			visible={visible}
			onRequestClose={opening.onDone}
			fullScreen
			animationType={reduceMotion ? "none" : "fade"}
			frameStyle={styles.frame}
			contentContainerStyle={styles.page}
			scrollViewProps={{ contentInsetAdjustmentBehavior: "never" }}
			testID="season-3-opening"
		>
			{visible && <Opening reduced={reduceMotion} {...opening} />}
		</AdaptiveModalScaffold>
	);
}

function Opening({ reduced, finale, onDone, receiptOnly, pending }: Omit<Props, "visible"> & { reduced: boolean }) {
	const [page, setPage] = useState<"film" | "story" | "welcome">(
		receiptOnly ? "welcome" : reduced || Platform.OS === "web" ? "story" : "film",
	);
	const read = useCallback(() => setPage("story"), []);
	const welcome = useCallback(() => setPage("welcome"), []);
	if (page === "film" && !reduced) return <FarmFilm onFinish={welcome} onRead={read} />;
	return (
		<Sticker color="paper" pad style={styles.note}>
			<Kicker align="center">Season three</Kicker>
			<PageTitle align="center" accessibilityRole="header">Rosie’s Farm</PageTitle>
			<Image source={ROSIE} style={styles.rosie} resizeMode="contain" accessible={false} />
			{page !== "welcome" && (
				<PrintedStory />
			)}
			{finale.titles.length > 0 && (
				<View style={styles.titles}>
					<BodySm align="center">Your titles from The Feast</BodySm>
					<HandLg align="center">{finale.titles.join(" · ")}</HandLg>
				</View>
			)}
			{finale.reset && (
				<BodySm align="center">
					Your regular tickle bank started fresh. You kept your sponsored tickles, lifetime total and keepsakes.
				</BodySm>
			)}
			{pending && (
				<BodySm align="center">Still checking your Feast records. You can go ahead and see them next time.</BodySm>
			)}
			{!receiptOnly && (
				<Body align="center">Pick the ripe Clover for Pip’s picnic. The first harvest covers all three Lunches, no tickles needed.</Body>
			)}
			<Button full size="lg" onPress={onDone} testID="farm-story-done">To the farm</Button>
		</Sticker>
	);
}

function PrintedStory() {
	return (
		<Body align="center">
			After The Feast, one little seed was left. Rosie found it at dawn and tucked it in the soil.
			Then came a tickle and one very big giggle. Up came the clover. The whole farm woke up,
			and the valley friends came running.
		</Body>
	);
}

function FarmFilm({ onFinish, onRead }: { onFinish: () => void; onRead: () => void }) {
	const { width, height, fontScale } = useWindowDimensions();
	const insets = useSafeAreaInsets();
	// The native player can report zero safe insets inside an iOS Modal.
	// Leave room for both the gesture bar and a wrapped row of controls.
	const safeArea = Math.max(insets.top + insets.bottom, Platform.OS === "ios" ? 100 : 48);
	const controls = fontScale > 1.3 ? 170 : 104;
	const filmWidth = Math.min(width, Math.max(150, (height - safeArea - controls) * 9 / 16));
	const player = useVideoPlayer(FILM, (video) => {
		video.loop = false;
		video.muted = true;
		video.play();
	});
	useEffect(() => {
		const ended = player.addListener("playToEnd", onFinish);
		const status = player.addListener("statusChange", (event) => {
			if (event.status === "error") onRead();
		});
		if (player.status === "error") onRead();
		// The bundled film runs 22 seconds. A stalled decoder cannot trap the player.
		const timeout = setTimeout(onRead, 35_000);
		return () => {
			clearTimeout(timeout);
			status.remove();
			ended.remove();
		};
	}, [onFinish, onRead, player]);
	return (
		<>
			<VideoView
				player={player}
				style={{ width: filmWidth, aspectRatio: 9 / 16 }}
				contentFit="contain"
				nativeControls={false}
				accessibilityLabel="Rosie’s Farm opening film"
			/>
			<View style={styles.buttons}>
				<Button variant="handLinkOnDark" onPress={onRead} testID="farm-story-read">Read story</Button>
				<Button variant="lilac" onPress={onFinish} testID="farm-story-skip">Skip story</Button>
			</View>
		</>
	);
}

const styles = StyleSheet.create({
	frame: { backgroundColor: WHIMSY.bark },
	page: {
		flexGrow: 1, alignItems: "center", justifyContent: "center", gap: SPACE.md,
		paddingHorizontal: 0, paddingVertical: SPACE.md,
	},
	buttons: { flexDirection: "row", flexWrap: "wrap", gap: SPACE.md, alignItems: "center", justifyContent: "center" },
	note: { width: "91%", maxWidth: 420, alignItems: "center", gap: SPACE.md, paddingVertical: SPACE.xl },
	rosie: { width: ART_SIZE.portrait, height: ART_SIZE.bubble },
	titles: { backgroundColor: WHIMSY.cream, alignSelf: "stretch", padding: SPACE.sm },
});
