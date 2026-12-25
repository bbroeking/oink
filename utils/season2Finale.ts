import { FARM_SEASON_ID, isRecord } from "./farm/model";

const TITLES = [
	["feast_companion", "Feast Companion"],
	["feast_finisher", "Feast Finisher"],
] as const;

export function transitionKey(userId: string) {
	return `opening:${FARM_SEASON_ID}:${userId}`;
}

/** Eligibility and XP are historical. Only a grant receipt means the title is in the Wardrobe. */
export function season2Finale(finale: unknown, archive: unknown) {
	const ids = isRecord(finale) && finale.ok === true && finale.granted === true && Array.isArray(finale.title_ids)
		? finale.title_ids : [];
	const titles = TITLES.filter(([id]) => ids.includes(id)).map(([, label]) => label);
	const reset = isRecord(archive) && archive.ok === true && archive.season_id === FARM_SEASON_ID
		&& Array.isArray(archive.kinds) && archive.kinds.includes("tickle_bank");
	return { titles, reset };
}

/** Distinguish a verified empty receipt from a slow request or an old season's reply. */
export function confirmedFinale(finale: unknown, archive: unknown) {
	if (!isRecord(finale) || finale.ok !== true || !Array.isArray(finale.title_ids)
		|| finale.granted !== (finale.title_ids.length > 0)
		|| !isRecord(archive) || archive.ok !== true || archive.season_id !== FARM_SEASON_ID
		|| !Array.isArray(archive.kinds)) return null;
	return season2Finale(finale, archive);
}

/** The default theme can label unknown content, but it cannot start an old film. */
export function shouldShowHungerIntro(activeId: string | null | undefined) {
	return activeId === "snout_season_1";
}
