import { CROPS, fairDays, UPGRADES, type Crop, type Farm, type Guest, type Guestbook, type Meal } from "./model";
import { bedStage, CROP_NAMES, IMPROVEMENTS, nextProject } from "./rules";

// The farm RPC owns the three offers and all debits. These are previews.
export const RECIPES = {
	clover: { name: "Clover picnic", clover: 3, moonberry: 0, cost: "3 Lunches" },
	moonberry: { name: "Moonberry tart", clover: 0, moonberry: 5, cost: "5 Moonberries" },
	mixed: { name: "Fair tray", clover: 2, moonberry: 1, cost: "2 Lunches + 1 Moonberry" },
} as const;

export const FAIR_TITLES = {
	fair_host: "Fair Host",
	friend_of_the_valley: "Friend of the Valley",
	keeper_of_the_guestbook: "Keeper of the Guestbook",
} as const;

export function guestName(guest: Guest) {
	return guest[0].toUpperCase() + guest.slice(1);
}

export function remainingPicnics(farm: Farm) {
	return fairDays(farm.server_now, farm.season_ends_at) - Number(farm.fair.today);
}

/** A crop ripening exactly at the end is already too late to gather. */
export function ticklesToFinish(farm: Farm, readyAt: number) {
	if (!farm.season_ends_at) return 0;
	const lateBy = readyAt - Date.parse(farm.season_ends_at);
	return lateBy < 0 ? 0 : Math.floor(lateBy / (10 * 60_000)) + 1;
}

export function farmClock(iso: string, now: number, endsAt?: string): string {
	// A bed that ripens at 7:14:51 should invite the player back at 7:15.
	const date = new Date(Math.ceil(Date.parse(iso) / 60_000) * 60_000);
	if (endsAt && date.getTime() >= Date.parse(endsAt)) return "just before closing";
	return localTime(date, now);
}

export function closingTime(endsAt: string, now: number) {
	return localTime(new Date(endsAt), now);
}

function localTime(date: Date, now: number) {
	const time = date.toLocaleTimeString(undefined, {
		hour: "numeric", minute: "2-digit", second: date.getSeconds() ? "2-digit" : undefined,
	});
	return date.toDateString() === new Date(now).toDateString() ? `at ${time}` : `tomorrow at ${time}`;
}

export function picnic(farm: Farm, book: Guestbook, now: number, meal: Meal = book.plan) {
	const guest = book.offers[meal];
	const recipe = RECIPES[meal];
	const needs = CROPS.filter((crop) => farm.stock[crop] < recipe[crop]);
	const ready = needs.length === 0;
	// A Moonberry invitation can be picked before its roots have woken up.
	// Picking Clover is the only productive first move in that case.
	const crop = !ready && farm.harvests === 0 ? "clover"
		: needs.find((kind) => bedStage(farm, kind, now) === "ready")
			?? needs.find((kind) => !farm.beds[kind])
			?? needs[0];
	const stage = crop && bedStage(farm, crop, now);
	const next: Crop | "fair" = crop && stage !== "growing" ? crop : "fair";
	const verb = stage === "ready" ? "Harvest" : crop === "clover" ? "Plant" : "Tend";
	const bed = crop && farm.beds[crop];
	let action = "Serve now";
	if (crop) {
		if (stage === "growing" && bed) {
			action = ticklesToFinish(farm, Date.parse(bed.ready_at)) ? "Tickle to grow"
				: `Pick ${farmClock(bed.ready_at, now, farm.season_ends_at)}`;
		} else action = `${verb} ${CROP_NAMES[crop]}`;
	} else if (farm.fair.today) {
		action = !book.reopens_at ? "Meal ready" : Date.parse(book.reopens_at) <= now
			? "Check the Fair" : `Serve ${farmClock(book.reopens_at, now)}`;
	}
	return { guest, name: guestName(guest), recipe, ready, crop, stage, next, action };
}

// Offer a second purpose only when the next meal is covered. This is
// advice, not a lock on stock. The player can still spend it elsewhere.
export function spareGoal(farm: Farm, book: Guestbook) {
	const meal = RECIPES[book.plan];
	const spare = (crop: Crop) => farm.stock[crop] - meal[crop];
	if (!farm.fair.today || CROPS.some((crop) => spare(crop) < 0)) return null;
	const item = UPGRADES.find((id) => !farm.improvements[id]);
	if (item) {
		const price = IMPROVEMENTS[item];
		const crop = CROPS.find((id) => spare(id) < price[id]);
		return { item, crop, short: crop ? price[crop] - spare(crop) : 0 };
	}
	const project = nextProject(farm.valley.total);
	if (project ? farm.valley.today >= 3 : farm.heirlooms.bunting || farm.valley.mine > 0) return null;
	const crop = CROPS.find((id) => spare(id) >= 3);
	return crop ? { project, crop } : null;
}
