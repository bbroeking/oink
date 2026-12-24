// PostgREST returns jsonb. A corrupt or older response must never make up a
// reward, enable an action or put another player's Home on screen.
export const FARM_SEASON_ID = "snout_season_3";
export const CROPS = ["clover", "moonberry"] as const;
export const UPGRADES = ["duckling", "rabbit", "glasshouse", "mill"] as const;
export const HEIRLOOMS = ["ribbon", "bunting", "jam"] as const;
export const MEALS = ["clover", "moonberry", "mixed"] as const;
export const GUESTS = {
	clover: ["pip", "hazel", "moss"],
	moonberry: ["luna", "fern", "bramble"],
	mixed: ["dot", "ash", "maple"],
} as const;
export type Meal = (typeof MEALS)[number];
export type Guest = (typeof GUESTS)[Meal][number];
export const GUEST_IDS = MEALS.flatMap((meal): readonly Guest[] => GUESTS[meal]);
export type Crop = (typeof CROPS)[number];
export type Upgrade = (typeof UPGRADES)[number];
export type Heirloom = (typeof HEIRLOOMS)[number];
export type Decoration = "none" | Heirloom;
export type Beat = "left" | "right" | "up" | "down";
export type BedStage = "locked" | "empty" | "growing" | "ready";
export type Ribbon = "none" | "blue" | "silver" | "gold";

export type FarmIntent =
	| { action: "plant"; crop: Crop; compost: boolean }
	| { action: "harvest"; crop: Crop; beats: readonly Beat[] }
	| { action: "collect" }
	| { action: "plan"; guest: Guest }
	| { action: "enter"; guest?: Guest }
	| { action: "contribute" | "supply"; crop: Crop }
	| { action: "improve"; item: Upgrade }
	| { action: "decorate"; item: Decoration }
	| { action: "share"; enabled: boolean };

export interface Bed {
	planted_at: string;
	ready_at: string;
	composted: boolean;
}
export interface Guestbook {
	plan: Meal;
	last: Guest | null;
	offers: Record<Meal, Guest>;
	visits: Record<Guest, number>;
	reopens_at: string | null;
}
export interface Farm {
	season_id: typeof FARM_SEASON_ID;
	server_now: string;
	season_ends_at?: string;
	revision: number;
	stock: Record<Crop | "compost" | "seeds", number>;
	beds: Partial<Record<Crop, Bed>>;
	harvests: number;
	harvests_today: number;
	basket_at: string;
	basket: number;
	improvements: Record<Upgrade, boolean>;
	valley: { total: number; mine: number; today: number };
	fair: { today: boolean; best: number; entries: number };
	guestbook?: Guestbook;
	sharing: boolean;
	decoration: Decoration;
	heirlooms: Record<Heirloom, boolean>;
}
export interface FarmNeighbor {
	id: string;
	name: string;
}
export interface FarmVisit {
	name: string;
	beds: Record<Crop, BedStage>;
	improvements: Farm["improvements"];
	decoration: Decoration;
	ribbon: Ribbon;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}
function count(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max;
}
function timestamp(value: unknown): value is string {
	return typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value));
}
function validBed(value: unknown): value is Bed {
	return isRecord(value) && timestamp(value.planted_at) && timestamp(value.ready_at)
		&& Date.parse(value.ready_at) >= Date.parse(value.planted_at) && typeof value.composted === "boolean";
}
function flags<K extends string>(value: unknown, keys: readonly K[]): value is Record<K, boolean> {
	return isRecord(value) && keys.every((key) => typeof value[key] === "boolean");
}
function decoration(value: unknown): value is Decoration {
	return value === "none" || HEIRLOOMS.some((item) => value === item);
}
const UTC_DAY = 86_400_000;

// The end is exclusive. Include today and any partial final UTC day.
export function fairDays(serverNow: string, endsAt?: string) {
	if (endsAt === undefined) return Infinity;
	return Math.ceil(Date.parse(endsAt) / UTC_DAY) - Math.floor(Date.parse(serverNow) / UTC_DAY);
}

function validGuestbook(value: unknown, today: boolean, serverNow: string, endsAt?: string): value is Guestbook {
	if (!isRecord(value) || !MEALS.some((meal) => meal === value.plan)) return false;
	const { visits, offers, last, reopens_at } = value;
	if (!isRecord(visits) || !GUEST_IDS.every((guest) => count(visits[guest]))) return false;
	if (!isRecord(offers) || !MEALS.every((meal) => GUESTS[meal].some((guest) => guest === offers[meal]))) return false;
	if (last === null) return !today && reopens_at === null && GUEST_IDS.every((guest) => visits[guest] === 0);
	const willReopen = today && fairDays(serverNow, endsAt) > 1;
	return GUEST_IDS.some((guest) => guest === last && visits[guest] !== 0)
		&& (willReopen ? timestamp(reopens_at)
			&& Date.parse(reopens_at) === (Math.floor(Date.parse(serverNow) / UTC_DAY) + 1) * UTC_DAY
			: reopens_at === null);
}
function isFarm(value: unknown): value is Farm {
	if (!isRecord(value) || value.season_id !== FARM_SEASON_ID || !count(value.revision)) return false;
	const { stock, beds, valley, fair, improvements } = value;
	return timestamp(value.server_now) && timestamp(value.basket_at)
		&& (value.season_ends_at === undefined || (timestamp(value.season_ends_at)
			&& Date.parse(value.season_ends_at) > Date.parse(value.server_now)))
		&& count(value.harvests) && count(value.harvests_today, value.harvests)
		&& flags(improvements, UPGRADES) && count(value.basket, improvements.mill ? 6 : 3)
		&& isRecord(stock) && [...CROPS, "compost", "seeds"].every((key) => count(stock[key]))
		&& isRecord(beds) && CROPS.every((crop) => !(crop in beds) || validBed(beds[crop]))
		&& isRecord(fair) && typeof fair.today === "boolean" && count(fair.best, 7) && count(fair.entries, fair.best)
		&& (value.guestbook === undefined || validGuestbook(value.guestbook, fair.today, value.server_now, value.season_ends_at))
		&& isRecord(valley) && count(valley.total, 72) && count(valley.mine, valley.total)
		&& count(valley.today, Math.min(valley.mine, 3))
		&& typeof value.sharing === "boolean" && decoration(value.decoration) && flags(value.heirlooms, HEIRLOOMS);
}
export function parseFarm(value: unknown): Farm | null {
	return isFarm(value) ? value : null;
}
function hasName(value: unknown): value is string {
	return typeof value === "string" && value.trim().length > 0;
}
function isNeighbor(value: unknown): value is FarmNeighbor {
	return isRecord(value) && hasName(value.name) && typeof value.id === "string"
		&& /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value.id);
}
export function parseNeighbors(value: unknown): FarmNeighbor[] | null {
	return Array.isArray(value) && value.every(isNeighbor) ? value.map(({ id, name }) => ({ id, name })) : null;
}
function isStage(value: unknown): value is BedStage {
	return value === "empty" || value === "growing" || value === "ready" || value === "locked";
}
export function parseVisit(value: unknown): FarmVisit | null {
	if (!isRecord(value) || !hasName(value.name) || !isRecord(value.beds)) return null;
	const { name, beds, improvements, decoration: item, ribbon } = value;
	if (!isStage(beds.clover) || !isStage(beds.moonberry) || !flags(improvements, UPGRADES) || !decoration(item)
		|| (ribbon !== "none" && ribbon !== "blue" && ribbon !== "silver" && ribbon !== "gold")) return null;
	return { name, beds: { clover: beds.clover, moonberry: beds.moonberry }, improvements, decoration: item, ribbon };
}
