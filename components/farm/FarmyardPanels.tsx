import React from "react";
import { View } from "react-native";
import { Body, BodySm, Button, CardTitle, HandLg, Sticker } from "@/components/ui";
import { TILT } from "@/constants/theme";
import { UPGRADES } from "@/utils/farm/model";
import { basketAt, BASKET_INTERVAL, IMPROVEMENTS, timeLeft } from "@/utils/farm/rules";
import { FarmArt } from "./FarmArt";
import { farmStyles as s, type PanelProps } from "./FarmControls";

export function BasketPanel({ farm, now, busy, submit }: PanelProps & { now: number }) {
	const amount = basketAt(farm, now);
	const base = amount - (farm.improvements.duckling && amount > 0 ? 1 : 0);
	const cap = farm.improvements.mill ? 6 : 3;
	const until = Date.parse(farm.basket_at) + (base + 1) * BASKET_INTERVAL - now;
	return (
		<View style={s.block}>
			<View style={s.center}>
				<FarmArt name="basket" size={128} />
				<CardTitle align="center">{amount ? `${amount} Compost waiting` : "The basket is filling"}</CardTitle>
				<Body align="center">{`You get 1 Compost every 4 hours, up to ${cap}. Collecting starts a fresh basket.`}</Body>
				{farm.improvements.duckling && <HandLg align="center">Duckling adds 1 extra at collection.</HandLg>}
				<BodySm align="center" tone="secondary">
					{base >= cap ? "Basket full" : `Next Compost in ${timeLeft(until)}`}
				</BodySm>
			</View>
			<Button
				full
				testID="farm-collect"
				disabled={busy || amount === 0}
				onPress={() => void submit({ action: "collect" })}
			>
				{amount ? `Collect ${amount} Compost` : "Nothing to collect yet"}
			</Button>
		</View>
	);
}

export function YardPanel({ farm, busy, submit }: PanelProps) {
	return (
		<View style={s.block}>
			{UPGRADES.map((item, index) => {
				const { name, clover, moonberry, benefit } = IMPROVEMENTS[item];
				const owned = farm.improvements[item];
				const costly = farm.stock.clover < clover || farm.stock.moonberry < moonberry;
				const cost = [clover && `${clover} Lunches`, moonberry && `${moonberry} Moonberries`].filter(Boolean).join(" + ");
				return (
					<Sticker key={item} pad color={owned ? "sage" : "paper"} shadow="sm" rotate={index % 2 ? TILT.card : -TILT.card} style={s.stack}>
						<View style={s.row}>
							<FarmArt name={item} size={78} />
							<View style={s.flex}>
								<CardTitle>{name}</CardTitle>
								<BodySm>{benefit}</BodySm>
							</View>
						</View>
						{owned ? <HandLg align="center">At home on your farm</HandLg> : (
							<>
								<BodySm align="center">{cost}</BodySm>
								<Button
									full size="sm"
									testID={`farm-buy-${item}`}
									disabled={busy || costly}
									onPress={() => void submit({ action: "improve", item })}
									accessibilityLabel={`${index < 2 ? "Invite" : "Build"} ${name} for ${cost}`}
								>
									{`${index < 2 ? "Invite" : "Build"} ${name}`}
								</Button>
							</>
						)}
					</Sticker>
				);
			})}
		</View>
	);
}
