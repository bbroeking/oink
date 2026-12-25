import React from "react";
import { Image, StyleSheet, View, type ImageSourcePropType } from "react-native";
import type { Farm, FarmVisit, Heirloom, Ribbon } from "@/utils/farm/model";
import { ribbonFor } from "@/utils/farm/rules";

// Nine cells share a transparent gutter. The 1254px master has 418px cells.
// Clipping a single bundled source keeps the small art decoded only once.
const SHEET = require("../../assets/images/farm/farm-sprites.png");
export const FARMYARD = require("../../assets/images/farm/farmyard.png");
const CELL = {
	duckling: 0, rabbit: 1, basket: 2,
	glasshouse: 3, mill: 4, bridge: 5,
	sprouts: 6, clover: 7, moonberry: 8,
} as const;
const OBJECTS = {
	apples: require("../../assets/images/habitat/apple_basket.png"),
	lantern: require("../../assets/images/habitat/firefly_lantern.png"),
	seeds: require("../../assets/images/farm/clover-seed-mark.png"),
	lunch: require("../../assets/images/farm/adventure-provision-clover-lunch.png"),
	berries: require("../../assets/images/farm/harvest-basket-moonberries.png"),
	ribbon: require("../../assets/images/farm/fair-ribbons.png"),
	bunting: require("../../assets/images/habitat/barn_bunting.png"),
	jam: require("../../assets/images/habitat/expansion/strawberry_jam_jar.png"),
} satisfies Record<Heirloom | "apples" | "lantern" | "seeds" | "lunch" | "berries", ImageSourcePropType>;
export type FarmPicture = keyof typeof CELL | keyof typeof OBJECTS;
export type Stock = keyof Farm["stock"];
export const PRODUCE = { clover: "Lunches", moonberry: "Moonberries" } as const;

// When there's no award yet, preview the first ribbon a player can earn.
const RIBBONS = { none: 0, blue: 0, silver: 1, gold: 2 } satisfies Record<Ribbon, number>;

export function FarmArt({ name, size, testID, ribbon = "none" }: {
	name: FarmPicture; size: number; testID?: string; ribbon?: Ribbon;
}) {
	const frame = { width: size, height: size };
	if (name === "ribbon") {
		return (
			<View style={[styles.cell, frame]} testID={testID} pointerEvents="none" accessible={false}>
				<Image source={OBJECTS.ribbon} accessible={false} testID={`farm-rosette-${ribbon}`}
					style={{ width: 3 * size, height: size, left: -RIBBONS[ribbon] * size }} />
			</View>
		);
	}
	if (name in OBJECTS) {
		return <Image source={OBJECTS[name as keyof typeof OBJECTS]} style={frame} testID={testID} resizeMode="contain" accessible={false} />;
	}
	const i = CELL[name as keyof typeof CELL];
	return (
		<View style={[styles.cell, frame]} testID={testID} pointerEvents="none" accessible={false}>
			<Image
				source={SHEET}
				accessible={false}
				resizeMode="stretch"
				style={{ width: 3 * size, height: 3 * size, left: -(i % 3) * size, top: -Math.floor(i / 3) * size }}
			/>
		</View>
	);
}

export function FarmResidents({ farm, w, h }: {
	farm: Pick<Farm, "improvements" | "decoration" | "fair"> | FarmVisit; w: number; h: number;
}) {
	const details: [FarmPicture, number, number, number][] = [];
	const owned = farm.improvements;
	const ribbon = "fair" in farm ? ribbonFor(farm.fair.best) : farm.ribbon;
	// Keep the blades between the tickle total and the visiting guest on short phones.
	if (owned.mill) details.push("fair" in farm && h < 690
		? ["mill", 0.1, 0.334, 0.188] : ["mill", 0.750, 0.324, 0.195]);
	if (owned.glasshouse) details.push(["glasshouse", 0.80, 0.438, 0.312]);
	if (owned.rabbit) details.push(["rabbit", 0.642, 0.491, 0.154]);
	if (owned.duckling) details.push(["duckling", 0.115, 0.56, 0.158]);
	if (farm.decoration === "bunting") details.push(["bunting", 0.39, 0.236, 0.395]);
	if (farm.decoration === "jam") details.push(["jam", 0.645, 0.561, 0.12]);
	if (farm.decoration === "ribbon") details.push(["ribbon", 0.449, 0.284, 0.131]);
	return (
		<View pointerEvents="none" style={StyleSheet.absoluteFill}>
			{details.map(([name, x, y, fraction]) => {
				const side = Math.min(w, h * 0.63) * fraction;
				return (
					<View key={name} style={{ position: "absolute", left: w * x - side / 2, top: h * y - side / 2 }}>
						<FarmArt name={name} size={side} ribbon={ribbon} testID={`farm-resident-${name}`} />
					</View>
				);
			})}
		</View>
	);
}

const styles = StyleSheet.create({ cell: { overflow: "hidden" } });
