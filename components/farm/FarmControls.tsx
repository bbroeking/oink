import React from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { BodySm, CardTitle, Icon, Label, Sticker } from "@/components/ui";
import { PRESSED_FLAT, RADII, SPACE, TAP_MIN, TILT, WHIMSY } from "@/constants/theme";
import { GUEST_IDS, type Farm, type FarmIntent, type Guest, type Ribbon } from "@/utils/farm/model";
import { FarmArt, type FarmPicture, type Stock } from "./FarmArt";

export type Page = keyof typeof PAGES | Guest;
export function isGuestPage(page: Page): page is Guest {
	return GUEST_IDS.some((guest) => guest === page);
}
export interface PanelProps {
	farm: Farm;
	busy: boolean;
	submit: (intent: FarmIntent) => Promise<boolean>;
}
export const PAGES = {
	book: "Farm book", clover: "Clover", moonberry: "Moonberry", basket: "Welcome-back basket",
	yard: "Helpers & buildings", projects: "Valley projects", fair: "County Fair",
	guests: "Choose a guest", guestbook: "Guestbook",
	friends: "Neighbors", heirlooms: "Heirlooms",
} as const;

const STOCK: readonly [Stock, FarmPicture, string][] = [
	["clover", "lunch", "Lunches"], ["moonberry", "berries", "Moonberries"],
	["seeds", "seeds", "Seeds"], ["compost", "basket", "Compost"],
];

export function FarmStock({ stock }: { stock: Farm["stock"] }) {
	return (
		<View style={styles.stock}>
			{STOCK.map(([key, art, name]) => (
				<View key={key} style={styles.quantity} accessible accessibilityLabel={`${stock[key]} ${name}`}>
					<View style={styles.line}>
						<FarmArt name={art} size={30} />
						<CardTitle>{stock[key]}</CardTitle>
					</View>
					<BodySm align="center">{name}</BodySm>
				</View>
			))}
		</View>
	);
}

export function FarmLink({ picture, title, note, onPress, testID, ribbon }: {
	picture: FarmPicture; title: string; note: string; onPress: () => void; testID: string; ribbon?: Ribbon;
}) {
	return (
		<Pressable
			onPress={onPress}
			testID={testID}
			accessibilityRole="button"
			accessibilityLabel={`${title}. ${note}`}
			style={({ pressed }) => [styles.link, pressed && PRESSED_FLAT]}
		>
			<FarmArt name={picture} size={54} ribbon={ribbon} />
			<View style={styles.copy}>
				<CardTitle>{title}</CardTitle>
				<BodySm tone="secondary">{note}</BodySm>
			</View>
			<Icon name="chevronRight" size={18} color={WHIMSY.ink} />
		</Pressable>
	);
}

export function FarmChoice({ selected, onPress, disabled, children, testID }: {
	selected: boolean; onPress: () => void; disabled: boolean; children: string; testID: string;
}) {
	return (
		<Sticker
			color={selected ? "sage" : "paper"}
			shadow="sm"
			rotate={TILT.card}
			radius={RADII.md}
			onPress={onPress}
			testID={testID}
			disabled={disabled}
			accessibilityRole="checkbox"
			accessibilityLabel={children}
			accessibilityState={{ checked: selected, disabled }}
			style={styles.choice}
		>
			<Icon name={selected ? "check" : "plus"} size={18} color={WHIMSY.ink} />
			<Label style={styles.shrink}>{children}</Label>
		</Sticker>
	);
}

export const farmStyles = StyleSheet.create({
	block: { gap: SPACE.md },
	stack: { gap: SPACE.sm },
	center: { gap: SPACE.sm, alignItems: "center" },
	row: { flexDirection: "row", alignItems: "center", gap: SPACE.md },
	flex: { flex: 1 },
});
const styles = StyleSheet.create({
	stock: {
		backgroundColor: WHIMSY.cream, borderRadius: RADII.lg, flexDirection: "row", paddingVertical: SPACE.sm,
		flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-evenly", rowGap: SPACE.sm,
	},
	quantity: { minWidth: "22%", alignItems: "center", paddingHorizontal: SPACE.xs },
	line: { flexDirection: "row", alignItems: "center", gap: SPACE.xs, flexWrap: "wrap", justifyContent: "center" },
	link: {
		flexDirection: "row", alignItems: "center", gap: SPACE.md, paddingVertical: SPACE.sm,
		borderBottomWidth: StyleSheet.hairlineWidth, borderColor: WHIMSY.muteSoft, minHeight: TAP_MIN,
	},
	copy: { flex: 1, gap: SPACE.xxs },
	choice: {
		flexDirection: "row", alignItems: "center", gap: SPACE.sm, minHeight: TAP_MIN, justifyContent: "center",
		paddingHorizontal: SPACE.sm, paddingVertical: SPACE.sm,
	},
	shrink: { flexShrink: 1 },
});
