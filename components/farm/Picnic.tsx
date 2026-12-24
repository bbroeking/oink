import React from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { BodySm, Button, CardTitle, HandLg, Icon, Label, Sticker, Tape } from "@/components/ui";
import { ART_SIZE, CHROME_TYPE_CAP, RADII, SPACE, TAP_MIN, TILT, WHIMSY } from "@/constants/theme";
import { guestNotes, guestbookProgress, nextNote, NOTES_PER_GUEST } from "@/utils/farm/guestbook";
import { MEALS, type Crop, type Farm, type Guestbook } from "@/utils/farm/model";
import { closingTime, farmClock, guestName, picnic, RECIPES, remainingPicnics, spareGoal } from "@/utils/farm/picnic";
import { CROP_NAMES, IMPROVEMENTS, ribbonFor } from "@/utils/farm/rules";
import { PRODUCE } from "./FarmArt";
import { FairRibbon } from "./ValleyPanels";
import { FairGuest } from "./FairGuest";
import { FarmLink, farmStyles as s, type Page, type PanelProps } from "./FarmControls";

type Guide = { farm: Farm; book: Guestbook; now: number; go: (page: Page) => void };

export function PicnicSign({ farm, book, now, go, inBook, besideMound }: Guide & { inBook?: boolean; besideMound?: boolean }) {
	const { guest, name, action, recipe, next, ready } = picnic(farm, book, now);
	const { fontScale, width } = useWindowDimensions();
	const compact = !inBook && (besideMound || width < 400 || fontScale > 1.2);
	const finished = remainingPicnics(farm) === 0;
	const title = finished ? "Guestbook" : inBook ? "County Fair" : `${name}’s picnic`;
	const shortTitle = finished ? "Fair" : name;
	const detail = finished ? "Read notes" : inBook ? `${name} · ${recipe.cost}` : action;
	return (
		<Sticker
			testID={inBook ? "farm-open-fair" : "farm-next"} color={ready && !farm.fair.today ? "sun" : "paper"}
			rotate={TILT.reveal} radius={RADII.md} style={[styles.sign, !inBook && s.flex, compact && styles.compact]}
			onPress={() => go(inBook || finished ? "fair" : next)} accessibilityRole="button"
			accessibilityLabel={inBook || finished ? `${title}. ${detail}.` : `${title}. ${action}. ${recipe.cost}.`}
		>
			<Tape style={styles.tape} />
			{(!besideMound || width >= 410) && <FairGuest guest={finished && book.last ? book.last : guest}
				size={compact ? ART_SIZE.glyphMd : ART_SIZE.glyph} />}
			<View style={s.flex}>
				<CardTitle maxFontSizeMultiplier={CHROME_TYPE_CAP}>{compact ? shortTitle : title}</CardTitle>
				<Label maxFontSizeMultiplier={CHROME_TYPE_CAP}>{detail}</Label>
			</View>
			{inBook && <Icon name="chevronRight" size={18} color={WHIMSY.ink} />}
		</Sticker>
	);
}

export function CropGoal({ farm, book, now, go, crop }: Guide & { crop: Crop }) {
	if (remainingPicnics(farm) === 0) return null;
	const { guest, name, recipe, ready, next, action } = picnic(farm, book, now);
	if (ready && !farm.fair.today) {
		return <Button full variant="success" testID="farm-next-picnic" onPress={() => go("fair")}>
			{`Bring ${recipe.cost} to ${name}`}
		</Button>;
	}
	if (next !== "fair" && next !== crop && farm.stock[crop] >= recipe[crop]) {
		return <Button full variant="success" testID="farm-next-ingredient" onPress={() => go(next)}>
			{`${action} for ${name}`}
		</Button>;
	}
	if (!recipe[crop] && farm.harvests > 0) return null;
	return (
		<Sticker style={styles.goal} color="cream" shadow="sm" radius={RADII.md}
			testID="farm-next-picnic" onPress={() => go("fair")} accessibilityRole="button"
			accessibilityLabel={`${name}’s picnic. ${recipe.cost}. Open County Fair.`}>
			<FairGuest guest={guest} size={ART_SIZE.glyph} />
			<View style={s.flex}>
				<CardTitle>{name}’s picnic</CardTitle>
				<BodySm>{recipe.cost}</BodySm>
			</View>
			<Icon name="chevronRight" size={18} color={WHIMSY.ink} />
		</Sticker>
	);
}

export function PicnicPanel(props: Guide & PanelProps) {
	const { farm, book, busy, submit, go } = props;
	const { last } = book;
	const remaining = remainingPicnics(farm);
	const { count } = guestbookProgress(book);
	const note = last && guestNotes(last, book.visits[last]).at(-1);
	return (
		<View style={s.block}>
			{last && note && farm.fair.today && (
				<View style={s.row}>
					<FairGuest guest={last} size={ART_SIZE.thumb} />
					<View style={s.flex}>
						<CardTitle>{guestName(last)}’s {book.visits[last] > NOTES_PER_GUEST ? "last note" : "note"}</CardTitle>
						<HandLg>{note}</HandLg>
					</View>
				</View>
			)}
			{remaining === 0
				? <CardTitle align="center">That was the last picnic of the season.</CardTitle>
				: <Invitation {...props} remaining={remaining} />}
			<Button full variant="lilac" testID="farm-guestbook" onPress={() => go("guestbook")}>
				{`Guestbook · ${count} ${count === 1 ? "note" : "notes"}`}
			</Button>
			<FairRibbon {...farm.fair} />
			{remaining > 1 && <BodySm align="center">Serve one guest a day. The ribbon count starts fresh on Monday at midnight UTC. Your notes stay in the book.</BodySm>}
			{farm.heirlooms.ribbon && farm.decoration === "none" &&
				<Button variant="success" full disabled={busy} testID="farm-hang-ribbon"
					onPress={() => void submit({ action: "decorate", item: "ribbon" })}>
					{`Display my ${ribbonFor(farm.fair.best)} ribbon`}
				</Button>}
			{farm.decoration !== "none" &&
				<Button variant="link" full onPress={() => go("heirlooms")}>Change heirloom</Button>}
		</View>
	);
}

function Invitation({ farm, book, now, go, busy, submit, remaining }: Guide & PanelProps & { remaining: number }) {
	const { guest, name, recipe, ready, crop, action, stage } = picnic(farm, book, now);
	const { reopens_at } = book;
	return (
		<>
			<Sticker color="cream" pad shadow="sm" style={s.stack}>
				<View style={s.row}>
					<FairGuest guest={guest} size={ART_SIZE.thumb} />
					<View style={s.flex}>
						<BodySm tone="secondary">{remaining === 1 ? "Last picnic" : farm.fair.today ? "Next picnic" : "At the Fair"}</BodySm>
						<CardTitle>{name}’s picnic</CardTitle>
						<BodySm>{recipe.cost}</BodySm>
						<HandLg>{nextNote(book, guest)}</HandLg>
					</View>
				</View>
				{ready && !farm.fair.today &&
					<Button full disabled={busy} testID="farm-enter" onPress={() => void submit({ action: "enter", guest })}
						accessibilityLabel={`Serve ${name} for ${recipe.cost} and earn 5 XP`}>
						{`Serve ${name} · +5 XP`}
					</Button>}
				{crop && <Button full testID="farm-prepare" disabled={busy} onPress={() => go(crop)}>
					{stage === "growing" ? `Check ${CROP_NAMES[crop]}` : action}
				</Button>}
				{reopens_at && <BodySm align="center">{Date.parse(reopens_at) > now
					? `The Fair opens again ${farmClock(reopens_at, now)}.`
					: "Checking the new Fair day…"}</BodySm>}
				{remaining === 1 && !farm.fair.today && farm.season_ends_at && <BodySm align="center">
					{`The season ends ${closingTime(farm.season_ends_at, now)}.`}
				</BodySm>}
				<Button size="sm" full variant="link" disabled={busy} testID="farm-change-guest"
					onPress={() => go("guests")}>Choose another guest</Button>
			</Sticker>
			<SpareProduce farm={farm} book={book} go={go} />
		</>
	);
}

function SpareProduce({ farm, book, go }: Omit<Guide, "now">) {
	const goal = spareGoal(farm, book);
	if (!goal) return null;
	const name = guestName(book.offers[book.plan]);
	if (goal.item) {
		const { item, crop, short } = goal;
		const helper = IMPROVEMENTS[item].name;
		const unit = crop && (short > 1 ? PRODUCE[crop] : crop === "clover" ? "Lunch" : "Moonberry");
		return <FarmLink testID="farm-spare" picture={item}
			title={crop ? `${short} more ${unit} for ${helper}` : `See ${helper}`}
			note={crop ? `Keep ${RECIPES[book.plan].cost} for ${name}. Check ${CROP_NAMES[crop]}.`
				: `You have enough for ${helper} and ${name}’s picnic.`}
			onPress={() => go(crop ?? "yard")} />;
	}
	return <FarmLink testID="farm-spare" picture={goal.project ? "bridge" : "bunting"}
		title={goal.project ? `Help with the ${goal.project.name}` : "Earn Bridge bunting"}
		note={`Give 3 spare ${PRODUCE[goal.crop]} and keep ${name}’s share.`}
		onPress={() => go("projects")} />;
}

export function GuestList({ farm, book, busy, submit, go, now }: Guide & PanelProps) {
	if (remainingPicnics(farm) === 0) {
		return <Button full variant="lilac" onPress={() => go("fair")}>See the last picnic</Button>;
	}
	return (
		<View style={s.block}>
			<BodySm>Choose who to grow for. You can change your mind. You only spend produce when you serve a meal.</BodySm>
			{MEALS.map((meal) => {
				const { guest, name, recipe, ready } = picnic(farm, book, now, meal);
				const current = meal === book.plan;
				return (
					<Sticker key={guest} color={current ? "sage" : "paper"} pad shadow="sm" style={s.stack}>
						<View style={s.row}>
							<FairGuest guest={guest} size={ART_SIZE.thumb} />
							<View style={s.flex}>
								<CardTitle>{name}</CardTitle>
								<BodySm>{recipe.name} · {recipe.cost}</BodySm>
								<BodySm tone="secondary">{nextNote(book, guest)}</BodySm>
								{ready && <HandLg>In stock</HandLg>}
							</View>
						</View>
						<Button size="sm" variant={current ? "link" : "lilac"} full disabled={busy}
							testID={`farm-plan-${guest}`}
							onPress={async () => {
								if (current || await submit({ action: "plan", guest })) go("fair");
							}}>
							{current ? `Keep ${name}’s place` : `Choose ${name}`}
						</Button>
					</Sticker>
				);
			})}
		</View>
	);
}

const styles = StyleSheet.create({
	sign: { flexDirection: "row", gap: SPACE.sm, alignItems: "center", minHeight: TAP_MIN,
		paddingHorizontal: SPACE.sm, paddingVertical: SPACE.sm },
	compact: { paddingVertical: SPACE.xs, gap: SPACE.xs },
	goal: { flexDirection: "row", gap: SPACE.sm, alignItems: "center", paddingHorizontal: SPACE.md, paddingVertical: SPACE.xs },
	tape: { position: "absolute", top: -7, left: "44%" },
});
