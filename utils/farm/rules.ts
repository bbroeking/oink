import type { Beat, BedStage, Crop, Farm, Ribbon, Upgrade } from "./model";

export const CROP_NAMES = { clover: "Clover", moonberry: "Moonberry" } as const;
export const RHYTHMS: Record<Crop, readonly Beat[]> = {
	clover: ["left", "right", "up"],
	moonberry: ["down", "left", "right", "up"],
};

export const IMPROVEMENTS = {
	duckling: { name: "Duckling", benefit: "Brings 1 extra Compost with every full or partial basket.", clover: 6, moonberry: 0 },
	rabbit: { name: "Rabbit", benefit: "Packs 1 extra Lunch with every Clover harvest.", clover: 0, moonberry: 8 },
	glasshouse: { name: "Glasshouse", benefit: "New crops grow 30 minutes faster.", clover: 10, moonberry: 5 },
	mill: { name: "Mill", benefit: "Stores up to 6 Compost in the basket instead of 3.", clover: 15, moonberry: 10 },
} satisfies Record<Upgrade, { name: string; benefit: string; clover: number; moonberry: number }>;

export const PROJECTS = [
	{ name: "Footbridge", goal: 12, line: "Give the little ones a dry way across the creek." },
	{ name: "Orchard", goal: 36, line: "Plant an apple tree for every bend in the path." },
	{ name: "Fairground lights", goal: 72, line: "String lanterns from the barn to the fair." },
];

export function nextProject(crates: number) {
	return PROJECTS.find((project) => crates < project.goal) ?? null;
}

export function ribbonFor(entries: number): Ribbon {
	return entries >= 5 ? "gold" : entries >= 3 ? "silver" : entries > 0 ? "blue" : "none";
}

/** The phone contributes elapsed time only. The server still decides every grant. */
export function farmTime(farm: Farm, receivedAt: number, localTime: number): number {
	return Date.parse(farm.server_now) + Math.max(0, localTime - receivedAt);
}

export function bedStage(farm: Farm, crop: Crop, now: number): BedStage {
	const bed = farm.beds[crop];
	if (!bed) return crop === "moonberry" && farm.harvests === 0 ? "locked" : "empty";
	return Date.parse(bed.ready_at) <= now ? "ready" : "growing";
}

export function cropPlan(farm: Farm, crop: Crop, compost: boolean) {
	const isClover = crop === "clover";
	return {
		minutes: (isClover ? 240 : 480) - (compost ? 120 : 0) - (farm.improvements.glasshouse ? 30 : 0),
		amount: (isClover ? 3 : 5) + (compost ? 1 : 0) + (isClover && farm.improvements.rabbit ? 1 : 0),
	};
}

export const BASKET_INTERVAL = 4 * 3600_000;

export function basketAt(farm: Farm, now: number) {
	const elapsed = Math.floor((now - Date.parse(farm.basket_at)) / BASKET_INTERVAL);
	const base = Math.min(farm.improvements.mill ? 6 : 3, Math.max(farm.basket, elapsed));
	return base + (base > 0 && farm.improvements.duckling ? 1 : 0);
}

export function timeLeft(ms: number): string {
	if (ms <= 0) return "Ready";
	if (ms < 60_000) return `${Math.ceil(ms / 1000)}s`;
	const minutes = Math.ceil(ms / 60_000);
	const whole = Math.floor(minutes / 60);
	const part = minutes % 60;
	return [whole && `${whole}h`, part && `${part}m`].filter(Boolean).join(" ");
}

/** Only the picture follows the finger. The swipe still uses the full gesture. */
export function harvestPull(crop: Crop, dx: number, dy: number) {
	const weight = crop === "clover" ? 1 : 0.65;
	return { x: 28 * weight * Math.tanh(dx / 48), y: 10 * weight * Math.tanh(dy / 32) };
}

export function swipeDirection(dx: number, dy: number): Beat | null {
	const x = Math.abs(dx);
	const y = Math.abs(dy);
	if (Math.max(x, y) < 24 || Math.max(x, y) < 1.25 * Math.min(x, y)) return null;
	return x > y ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up");
}

export function rhythmStep(crop: Crop, beats: readonly Beat[]): Beat | "complete" | "miss" {
	const phrase = RHYTHMS[crop];
	if (beats.some((beat, i) => beat !== phrase[i])) return "miss";
	return phrase[beats.length] ?? "complete";
}
