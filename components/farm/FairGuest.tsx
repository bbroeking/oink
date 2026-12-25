import React from "react";
import { Image, StyleSheet, View } from "react-native";
import { GUEST_IDS, type Guest } from "@/utils/farm/model";

const GUEST_SHEET = require("../../assets/images/farm/fair-guests.png");
// The painter left the second gutter just above the geometric third.
// These source-pixel strips keep all the owl's toes and Dot's ears.
const ROWS = [[0, 416], [416, 394], [810, 418]] as const;

export function FairGuest({ guest, size, testID }: { guest: Guest; size: number; testID?: string }) {
	const index = GUEST_IDS.indexOf(guest);
	const [top, height] = ROWS[Math.floor(index / 3)];
	const scale = size / 418;
	return (
		<View pointerEvents="none" accessible={false} testID={testID} style={{ width: size, height: size, justifyContent: "center" }}>
			<View style={{ width: size, height: height * scale, overflow: "hidden" }}>
				<Image
					accessible={false} source={GUEST_SHEET} resizeMode="stretch"
					style={[styles.sheet, { width: size * 3, height: size * 3, left: -(index % 3) * size, top: -top * scale }]}
				/>
			</View>
		</View>
	);
}

const styles = StyleSheet.create({ sheet: { position: "absolute" } });
