import React from "react";
import { View } from "react-native";
import { Body, BodySm, Button, CardTitle, HandLg, ProgressTrack, Sticker } from "@/components/ui";
import { TILT } from "@/constants/theme";
import { CROPS, HEIRLOOMS, type Farm, type Heirloom } from "@/utils/farm/model";
import { nextProject, PROJECTS, ribbonFor } from "@/utils/farm/rules";
import { FarmArt, PRODUCE } from "./FarmArt";
import { farmStyles as s, type Page, type PanelProps } from "./FarmControls";

const ILLUSTRATIONS = ["bridge", "apples", "lantern"] as const;

export function ProjectsPanel({ farm, busy, submit, go }: PanelProps & { go: (page: Page) => void }) {
	const { total, mine, today } = farm.valley;
	const target = nextProject(total);
	return (
		<View style={s.block}>
			{target ? (
				<>
					<ProgressTrack label="Herd crates" value={total} max={target.goal} tone="sage" />
					<BodySm align="center">{`You gave ${mine} in all · ${today} of 3 today`}</BodySm>
					<Body align="center">{target.line}</Body>
					{today < 3 ? CROPS.map((crop) => (
						<Button
							key={crop} full variant={crop === "clover" ? "success" : "lilac"}
							testID={`farm-give-${crop}`}
							disabled={busy || farm.stock[crop] < 3}
							onPress={() => void submit({ action: "contribute", crop })}
						>
							{`Give 3 ${PRODUCE[crop]} for 1 crate`}
						</Button>
					)) : <HandLg align="center">Bring another crate tomorrow.</HandLg>}
				</>
			) : (
				<>
					<CardTitle align="center">All three projects are finished!</CardTitle>
					<Body align="center">{`The herd delivered ${total} crates. You gave ${mine}.`}</Body>
					{farm.guestbook && !mine && !farm.heirlooms.bunting && (
						<>
							<Body>The Fair still needs a picnic crate. Give one to earn Bridge bunting.</Body>
							{CROPS.map((crop) => (
								<Button key={crop} full variant={crop === "clover" ? "success" : "lilac"}
									testID={`farm-supply-${crop}`} disabled={busy || farm.stock[crop] < 3}
									onPress={() => void submit({ action: "supply", crop })}>
									{`Give 3 ${PRODUCE[crop]} for bunting`}
								</Button>
							))}
						</>
					)}
					{farm.heirlooms.bunting && <Button variant="lilac" full testID="farm-see-bunting"
						onPress={() => go("heirlooms")}>See Bridge bunting</Button>}
				</>
			)}
			{PROJECTS.map(({ name, goal }, i) => (
				<View key={name} style={s.row}>
					<FarmArt name={ILLUSTRATIONS[i]} size={60} />
					<View style={s.flex}>
						<CardTitle>{name}</CardTitle>
						<BodySm tone={total >= goal ? "success" : "secondary"}>
							{total >= goal ? `Finished at ${goal} crates` : `${goal - total} more crates to reach ${goal}`}
						</BodySm>
					</View>
				</View>
			))}
		</View>
	);
}

export function FairRibbon({ best, entries }: Farm["fair"]) {
	const ribbon = ribbonFor(entries);
	return (
		<View style={s.block}>
			<Sticker color="cream" pad shadow="sm" style={s.row} rotate={TILT.card}>
				<FarmArt name="ribbon" size={78} ribbon={ribbon} />
				<View style={s.flex}>
					<CardTitle>{ribbon === "none" ? "A new Fair week" : `A ${ribbon} ribbon!`}</CardTitle>
					<BodySm>{best ? `Best ribbon so far · ${ribbonFor(best)}` : "Your first entry unlocks a ribbon to display."}</BodySm>
				</View>
			</Sticker>
			<ProgressTrack label="Entries this week" value={entries} max={7} notches={7} tone="sun" />
			<HandLg align="center">Blue at 1 · Silver at 3 · Gold at 5</HandLg>
		</View>
	);
}

export function FairPanel({ farm, busy, submit }: PanelProps) {
	const { today } = farm.fair;
	const canPay = farm.stock.clover >= 2 && farm.stock.moonberry >= 1;
	return (
		<View style={s.block}>
			<FairRibbon {...farm.fair} />
			<Body>Bring 2 Lunches and 1 Moonberry for 5 pass XP. You can enter once a day. The Fair starts fresh every Monday at midnight UTC.</Body>
			<Button
				testID="farm-enter" full disabled={busy || today || !canPay}
				onPress={() => void submit({ action: "enter" })}
			>
				{today ? "Entered today" : "Enter the Fair"}
			</Button>
			{!today && !canPay && <BodySm align="center">Harvest both crops to fill your tray.</BodySm>}
		</View>
	);
}

const HEIRLOOM_COPY: Record<Heirloom, [string, string]> = {
	ribbon: ["Fair ribbon", "Enter the County Fair once."],
	bunting: ["Bridge bunting", "Contribute a crate and finish the footbridge with the herd."],
	jam: ["Strawberry jam", "Claim the jam jar at tier 5 on the premium pass."],
};

export function HeirloomsPanel({ farm, busy, submit }: PanelProps) {
	return (
		<View style={s.block}>
			<Body>Choose one keepsake for the yard. Switch any time.</Body>
			{HEIRLOOMS.map((item) => {
				const [name, hint] = HEIRLOOM_COPY[item];
				const requirement = item === "bunting" && farm.guestbook && !nextProject(farm.valley.total)
					? "Give a picnic crate in Valley projects." : hint;
				const selected = farm.decoration === item;
				const unlocked = farm.heirlooms[item];
				return (
					<Sticker key={item} pad color={selected ? "sage" : "paper"} shadow="sm" style={s.row}>
						<FarmArt name={item} size={76} ribbon={ribbonFor(farm.fair.best)} />
						<View style={s.flex}>
							<CardTitle>{name}</CardTitle>
							{!unlocked ? <BodySm>{requirement}</BodySm> : (
								<Button
									size="sm" variant={selected ? "link" : "lilac"} disabled={busy}
									testID={selected ? "farm-display-none" : `farm-display-${item}`}
									accessibilityLabel={`${selected ? "Put away" : "Display"} ${name}`}
									onPress={() => void submit({ action: "decorate", item: selected ? "none" : item })}
								>
									{selected ? "Put away" : "Display"}
								</Button>
							)}
						</View>
					</Sticker>
				);
			})}
		</View>
	);
}
