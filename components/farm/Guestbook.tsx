import React from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { BodySm, Button, CardTitle, HandLg, Label, ProgressTrack, Sticker } from "@/components/ui";
import { ART_SIZE, RADII, SPACE, TILT } from "@/constants/theme";
import { guestMeal, guestNotes, guestbookProgress, NOTES_PER_GUEST } from "@/utils/farm/guestbook";
import { GUEST_IDS, GUESTS, type Guest, type Guestbook as Book } from "@/utils/farm/model";
import { FAIR_TITLES, guestName, RECIPES } from "@/utils/farm/picnic";
import { FairGuest } from "./FairGuest";
import { farmStyles as s, type Page } from "./FarmControls";

type Props = { book: Book; go: (page: Page) => void; remaining: number };

export function Guestbook({ book, go, remaining }: Props) {
	const { fontScale } = useWindowDimensions();
	const { met, count, target, goal } = guestbookProgress(book);
	const collecting = met === GUEST_IDS.length;
	const progress = collecting ? count : met;
	const reachable = target - progress <= remaining;
	return (
		<View style={s.block}>
			<View style={s.stack}>
				<CardTitle>{!goal ? FAIR_TITLES.keeper_of_the_guestbook : reachable ? `Next title · ${goal}` : "Your guests"}</CardTitle>
				<ProgressTrack label={collecting ? "Notes" : "Different guests"} tone="sage"
					value={progress} max={reachable || collecting ? target : GUEST_IDS.length} />
				<BodySm>{remaining > 0 && "Each guest writes five notes, one per visit. "}Tap a portrait to read their story.</BodySm>
			</View>
			<View style={styles.album}>
				{GUEST_IDS.map((guest) => {
					const notes = Math.min(book.visits[guest], NOTES_PER_GUEST);
					const name = guestName(guest);
					return (
						<Sticker key={guest} testID={`farm-page-${guest}`} shadow="sm" radius={RADII.md}
							style={[styles.page, { minWidth: 68 * fontScale }]} borderStyle={notes ? "solid" : "dashed"}
							color={notes === NOTES_PER_GUEST ? "sun" : notes ? "sage" : "cream"}
							accessibilityRole="button" accessibilityLabel={`${name}, ${notes} of ${NOTES_PER_GUEST} notes`}
							onPress={() => go(guest)}>
							<FairGuest guest={guest} size={ART_SIZE.thumb} />
							<Label align="center">{name}</Label>
							<BodySm align="center">{notes || !canInvite(book, guest, remaining) ? `${notes} / ${NOTES_PER_GUEST}` : "Meet me"}</BodySm>
						</Sticker>
					);
				})}
			</View>
		</View>
	);
}

// Only the served meal rotates. Count how many picnics it takes to reach this guest.
function canInvite(book: Book, guest: Guest, remaining: number) {
	const meal = guestMeal(guest);
	const order: readonly Guest[] = GUESTS[meal];
	const ahead = (order.indexOf(guest) - order.indexOf(book.offers[meal]) + order.length) % order.length;
	return ahead < remaining;
}

export function GuestPage({ book, guest, go, remaining }: Props & { guest: Guest }) {
	const meal = guestMeal(guest);
	const recipe = RECIPES[meal];
	const offered = book.offers[meal];
	const visits = book.visits[guest];
	const notes = guestNotes(guest, visits);
	return (
		<View style={s.block}>
			<View style={s.row}>
				<FairGuest guest={guest} size={ART_SIZE.bubble} />
				<View style={s.flex}>
					<CardTitle>{recipe.name}</CardTitle>
					<BodySm>{recipe.cost}</BodySm>
					<HandLg>{visits ? `${visits} ${visits === 1 ? "visit" : "visits"}` : "No visits"}</HandLg>
				</View>
			</View>
			{notes.map((note, index) => (
				<Sticker key={note} pad color="cream" shadow="sm" rotate={index % 2 ? TILT.card : -TILT.card}>
					<BodySm tone="secondary">{`Note ${index + 1} of ${NOTES_PER_GUEST}`}</BodySm>
					<HandLg>{note}</HandLg>
				</Sticker>
			))}
			{notes.length < NOTES_PER_GUEST && canInvite(book, guest, remaining) && (
				<BodySm>{offered === guest
					? `Serve ${guestName(guest)} at the Fair for the ${visits ? "next" : "first"} note.`
					: `Serve the ${recipe.name} to bring ${guestName(guest)} closer. Next in line is ${guestName(offered)}.`}</BodySm>
			)}
			{remaining > 0 && <Button variant="lilac" full onPress={() => go("guests")}>Choose a guest</Button>}
		</View>
	);
}

const styles = StyleSheet.create({
	album: { flexDirection: "row", flexWrap: "wrap", gap: SPACE.sm },
	page: { flexBasis: "30%", flexGrow: 1, alignItems: "center", padding: SPACE.xs, gap: SPACE.xxs },
});
