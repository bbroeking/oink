import React, { useEffect, useState } from "react";
import { AppState, Image, StyleSheet, View, useWindowDimensions } from "react-native";
import { Body, BodySm, Button, CardTitle, HandLg, LoadingBeat, Toggle } from "@/components/ui";
import { BORDER, RADII, SPACE, WHIMSY } from "@/constants/theme";
import { rpcAction } from "@/utils/rpc";
import {
	CROPS, UPGRADES, parseNeighbors, parseVisit, type FarmNeighbor, type FarmVisit, type BedStage,
} from "@/utils/farm/model";
import { CROP_NAMES, IMPROVEMENTS } from "@/utils/farm/rules";
import { FarmArt, FARMYARD, FarmResidents } from "./FarmArt";
import { FarmLink, farmStyles as s, type PanelProps } from "./FarmControls";

type Result =
	| { status: "loading" | "unavailable" | "offline" }
	| { status: "list"; friends: FarmNeighbor[] }
	| { status: "visit"; scene: FarmVisit };

async function readVisit(host: string | null): Promise<Result> {
	if (!host) {
		const reply = await rpcAction<{ neighbors: unknown }>("farm_neighbors");
		const friends = reply.ok && parseNeighbors(reply.neighbors);
		return friends ? { status: "list", friends } : { status: "offline" };
	}
	const reply = await rpcAction<{ visit: unknown }>("farm_visit", { p_host: host });
	if (!reply.ok && reply.reason === "network") return { status: "offline" };
	const scene = reply.ok && parseVisit(reply.visit);
	return scene ? { status: "visit", scene } : { status: "unavailable" };
}

export function NeighborsPanel({ farm, busy, submit, onVisit }: PanelProps & { onVisit: () => void }) {
	const [host, setHost] = useState<string | null>(null);
	const [request, retry] = useState(0);
	const [result, show] = useState<Result>({ status: "loading" });
	useEffect(() => {
		let current = true;
		const subscription = AppState.addEventListener("change", (state) => {
			// A friend may have opted out or blocked us while we were away.
			if (state === "active") retry((n) => n + 1);
			else { current = false; show({ status: "loading" }); }
		});
		void readVisit(host).then((reply) => { if (current) show(reply); });
		return () => { current = false; subscription.remove(); };
	}, [host, request]);

	const visit = (id: string | null) => {
		onVisit();
		show({ status: "loading" });
		setHost(id);
	};
	return (
		<View style={s.block}>
			{!host && (
				<>
					<Toggle
						standalone
						label="Let friends visit"
						testID="farm-sharing"
						value={farm.sharing}
						disabled={busy}
						onValueChange={(enabled) => void submit({ action: "share", enabled })}
					/>
					<BodySm>Friends can see your crops, helpers, buildings and keepsake. Your stock and timers stay private. Visitors can only look.</BodySm>
				</>
			)}
			{result.status === "loading" && <LoadingBeat label="Checking the gate" />}
			{result.status === "offline" && (
				<Button variant="lilac" full onPress={() => retry((n) => n + 1)}>Check the gate again</Button>
			)}
			{result.status === "list" && (
				result.friends.length ? result.friends.map((friend) => (
					<FarmLink
						key={friend.id} testID={`farm-visit-${friend.id}`} picture="bridge"
						title={friend.name} note="Visit their farm" onPress={() => visit(friend.id)}
					/>
				)) : (
					<View style={s.center}>
						<FarmArt name="bridge" size={96} />
						<CardTitle align="center">No open gates yet</CardTitle>
						<Body align="center">Friends will appear here when they open their farms. You can visit even if you keep yours private.</Body>
					</View>
				)
			)}
			{result.status === "visit" && <Postcard scene={result.scene} />}
			{result.status === "unavailable" && <Body align="center">This farm is closed. Try another neighbor.</Body>}
			{host && <Button full variant="lilac" onPress={() => visit(null)} testID="farm-leave-visit">Back to neighbors</Button>}
		</View>
	);
}

const STAGES: Record<BedStage, string> = { ready: "ready", growing: "growing", empty: "resting", locked: "asleep" };

function Postcard({ scene }: { scene: FarmVisit }) {
	const { width } = useWindowDimensions();
	const w = Math.min(314, width * 0.76);
	const h = w * 1.79;
	const names = UPGRADES.filter((item) => scene.improvements[item]).map((item) => IMPROVEMENTS[item].name);
	return (
		<View style={s.center}>
			<CardTitle align="center">{`${scene.name}’s farm`}</CardTitle>
			<View style={[styles.picture, { width: w, height: h * 0.7 }]} accessible={false}>
				<View style={{ width: w, height: h, top: -h * 0.09 }}>
					<Image source={FARMYARD} style={{ width: w, height: h }} resizeMode="stretch" accessible={false} />
					<FarmResidents w={w} h={h} farm={scene} />
					{CROPS.map((crop, index) => {
						const status = scene.beds[crop];
						return (status === "ready" || status === "growing") ? (
							<View key={crop} style={{ position: "absolute", top: h * 0.59, left: w * (index ? 0.34 : 0.03) }}>
								<FarmArt name={status === "ready" ? crop : "sprouts"} size={w * 0.3} />
							</View>
						) : null;
					})}
					<View style={{ position: "absolute", top: h * 0.59, left: w * 0.658 }}>
						<FarmArt name="basket" size={w * 0.30} />
					</View>
				</View>
			</View>
			<Body align="center">{CROPS.map((crop) => `${CROP_NAMES[crop]} is ${STAGES[scene.beds[crop]]}.`).join(" ")}</Body>
			{!!names.length && <BodySm align="center">{names.join(" · ")}</BodySm>}
			{scene.ribbon !== "none" && <HandLg align="center">{`Best at the Fair · ${scene.ribbon} ribbon`}</HandLg>}
		</View>
	);
}

const styles = StyleSheet.create({
	picture: {
		borderWidth: BORDER.ink, borderColor: WHIMSY.ink, borderRadius: RADII.lg,
		overflow: "hidden", marginVertical: SPACE.xs,
	},
});
