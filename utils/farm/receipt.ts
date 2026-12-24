import { isRecord, type FarmIntent } from "./model";
import { CROP_NAMES, IMPROVEMENTS } from "./rules";
import { FAIR_TITLES, guestName } from "./picnic";
import { NOTES_PER_GUEST } from "./guestbook";

export interface FarmFeedback {
	ok: boolean;
	message: string;
}

export function farmRefusal(reason: string): FarmFeedback {
	const messages: Record<string, string> = {
		network: "We lost touch with the farm. Check the latest stock before trying again.",
		stale: "The farm changed. Take another look before trying again.",
		short_stock: "Gather a little more produce first.",
		locked: "This is still locked.",
		occupied: "Something is already growing here.",
		no_seed: "You need a Clover Seed.",
		no_compost: "Collect more Compost or plant without it.",
		growing: "Give this crop a little longer.",
		empty: "This bed is empty.",
		basket_empty: "The basket is still filling.",
		owned: "Already at home on your farm.",
		entered: "You've entered the Fair today.",
		fair_finished: "You’ve served the last picnic of the season.",
		invalid_guest: "The guest list changed. Check who’s at the gate.",
		complete: "The herd has finished every project.",
		daily_limit: "You've given all three crates today.",
	};
	return { ok: false, message: Object.hasOwn(messages, reason) ? messages[reason] : "Check the farm and try again." };
}

function quantity(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** Summarize a confirmed action. Never rebuild awarded quantities from a preview. */
export function farmReceipt(intent: FarmIntent, receipt: unknown): FarmFeedback {
	if (!isRecord(receipt)) return farmRefusal("unknown");
	const xp = quantity(receipt.xp) ? ` · +${receipt.xp} XP` : "";
	const saved = (message: string) => ({ ok: true, message });
	switch (intent.action) {
		case "harvest": {
			if (receipt.crop !== intent.crop || !quantity(receipt.amount)) break;
			const produce = intent.crop === "clover" ? "Lunches" : "Moonberries";
			const flourish = receipt.bonus === true ? "Perfect harvest! " : "";
			return saved(`${flourish}+${receipt.amount} ${produce}${xp}`);
		}
		case "plant":
			if (receipt.crop === intent.crop) return saved(`${CROP_NAMES[intent.crop]} is growing.`);
			break;
		case "collect":
			if (quantity(receipt.amount)) return saved(`+${receipt.amount} Compost from your basket.`);
			break;
		case "improve":
			if (receipt.item === intent.item) return saved(`${IMPROVEMENTS[intent.item].name} has a place on your farm.`);
			break;
		case "contribute":
			if (receipt.crop === intent.crop && quantity(receipt.total)) return saved(`Crate ${receipt.total} delivered!`);
			break;
		case "supply":
			if (receipt.crop === intent.crop && receipt.item === "bunting") return saved("The Fair has your crate. You earned Bridge bunting!");
			break;
		case "plan":
			if (receipt.guest === intent.guest) return saved(`A place is set for ${guestName(intent.guest)}.`);
			break;
		case "enter":
			if (intent.guest) {
				if (receipt.guest !== intent.guest || !quantity(receipt.visits) || !quantity(receipt.entries)) break;
				const title = typeof receipt.title === "string" && Object.hasOwn(FAIR_TITLES, receipt.title)
					? FAIR_TITLES[receipt.title as keyof typeof FAIR_TITLES] : null;
				const visit = Number(receipt.visits) > NOTES_PER_GUEST ? "came back for a picnic" : "signed your guestbook";
				return saved(`${guestName(intent.guest)} ${visit}${xp}${title ? ` · Title earned · ${title}` : ""}`);
			}
			if (quantity(receipt.entries)) return saved(`Fair entry ${receipt.entries} this week${xp}`);
			break;
		case "decorate":
			if (receipt.item === intent.item) return saved(intent.item === "none" ? "Heirloom put away." : "Heirloom on display.");
			break;
		case "share":
			if (receipt.sharing === intent.enabled) return saved(intent.enabled ? "Friends can now visit." : "Your farm is private.");
	}
	return farmRefusal("unknown");
}
