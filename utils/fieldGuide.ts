// The Field Guide — client unlock state (spec 16).
//
// The Field Guide is the evergreen economy-discovery journal beside the seasonal
// Burrow Book. A page is a silhouette until the player first MEETS the thing;
// meeting it fires observeFieldGuide(id) from wherever that encounter is observed
// on the client (first patch find, first lucky number, first Exchange visit, …).
//
// FAIL-SOFT, like storybook_seen (utils/onboarding): unlock state mirrors in
// AsyncStorage so the whole feature works against today's prod schema (no table,
// no RPCs). observeFieldGuide marks the local mirror + fires the idempotent
// unlock RPC, all fail-soft — an un-pushed server or offline session never
// prevents the page from appearing in the Guide.
//
// DEPENDENCY NOTE: AsyncStorage + the rpc chain are require()d lazily inside the
// async paths so importing this module stays pure — nothing native for a test to
// mock unless it exercises the fetch/cache paths themselves (mirrors feedingConfig).

// ── Page-id whitelist (must match the migration's whitelist EXACTLY) ──────────
// Order is the shelf order. Echo is DELIBERATELY absent (founder cut, spec 16).
export const FIELD_GUIDE_PAGE_IDS = [
	"truffle",
	"golden_truffle",
	"lucky_number",
	"trough",
	// Was "mud_wrap" (the regen-wrap page) until the weekday rituals landed
	// and the page became the whole ritual lane (whitelisted on the server by
	// 20260915000000_weekday_rituals.sql).
	"rituals",
	"snouts",
	"exchange",
	"feeding_windows",
	// The Satchel (2026-09-16): the bag, the wish, the swap. Whitelisted on the
	// server by 20260917110000_field_guide_satchel_page.sql.
	"satchel",
	// The Ghost Sheep Trader (2026-09-17): a silhouette until the first sale.
	// Whitelisted on the server by 20260917170000_ghost_sheep_trader.sql.
	"trader",
	// The Pen (2026-09-18): send a pig to look for a Find. A silhouette until
	// the first send. Whitelisted on the server by 20260918120000_pig_errands.sql.
	"pen",
] as const;

export type FieldGuidePageId = (typeof FIELD_GUIDE_PAGE_IDS)[number];

const PAGE_SET: ReadonlySet<string> = new Set(FIELD_GUIDE_PAGE_IDS);

/** Whitelist guard — a forged/typo'd id never reaches the mirror or the RPC. */
export function isFieldGuidePageId(id: unknown): id is FieldGuidePageId {
	return typeof id === "string" && PAGE_SET.has(id);
}

/**
 * Pure unlock-state derivation: union the local mirror with the server ids,
 * drop anything off the whitelist, and return them in SHELF order. `server`
 * is null when the read failed / migration unpushed — then the local mirror
 * alone stands (never wrongly re-locks a page the player already met).
 * Exported as the test seam.
 */
export function deriveUnlockedPages(
	local: readonly string[],
	server: readonly string[] | null
): FieldGuidePageId[] {
	const set = new Set<FieldGuidePageId>();
	for (const id of local) if (isFieldGuidePageId(id)) set.add(id);
	if (server) for (const id of server) if (isFieldGuidePageId(id)) set.add(id);
	return FIELD_GUIDE_PAGE_IDS.filter((id) => set.has(id));
}

// ── In-memory unlock mirror ───────────────────────────────────────────────────
const STORAGE_KEY_PREFIX = "field_guide_unlocks_v2";
// Tri-state: undefined (unmanaged/test default), null (signed out), string (uid).
let activeUserId: string | null | undefined = undefined;
let sessionGeneration = 0;
let unlocked = new Set<FieldGuidePageId>();
let hydrated = false;
let hydrationPromise: Promise<void> | null = null;

function storageKey(): string | null {
	if (activeUserId === null) return null;
	return activeUserId
		? `${STORAGE_KEY_PREFIX}:${activeUserId}`
		: STORAGE_KEY_PREFIX;
}

/**
 * Scope the local mirror and AsyncStorage key to the active auth user.
 * Passing null (sign-out) clears memory and suppresses storage reads/writes
 * so a new account on the same device never inherits the prior user's unlocks.
 */
export function setFieldGuideUser(userId: string | null): void {
	if (activeUserId === userId) return;
	activeUserId = userId;
	sessionGeneration += 1;
	unlocked = new Set();
	hydrated = false;
	hydrationPromise = null;
}

/** The pages met so far this process (in shelf order). */
export function unlockedPages(): FieldGuidePageId[] {
	return FIELD_GUIDE_PAGE_IDS.filter((id) => unlocked.has(id));
}

function persistLocal(): void {
	const key = storageKey();
	if (!key) return;
	try {
		const { default: AsyncStorage } =
			require("@react-native-async-storage/async-storage") as typeof import("@react-native-async-storage/async-storage");
		AsyncStorage.setItem(key, JSON.stringify(unlockedPages())).catch(
			() => {}
		);
	} catch {
		// no-op — an unpersisted mirror just re-reveals once next cold start.
	}
}

/**
 * Hydrate the mirror from AsyncStorage (the last-known local set) once per
 * active user session. Fail-soft: missing/corrupt cache is ignored.
 */
export async function hydrateFieldGuideCache(): Promise<void> {
	if (hydrated) return;
	if (hydrationPromise) return hydrationPromise;
	const gen = sessionGeneration;
	const key = storageKey();
	if (!key) {
		hydrated = true;
		return;
	}
	const run = (async () => {
		try {
			const { default: AsyncStorage } =
				require("@react-native-async-storage/async-storage") as typeof import("@react-native-async-storage/async-storage");
			const raw = await AsyncStorage.getItem(key);
			if (sessionGeneration !== gen) return;
			if (raw) {
				const arr: unknown = JSON.parse(raw);
				if (Array.isArray(arr)) {
					for (const id of arr) if (isFieldGuidePageId(id)) unlocked.add(id);
				}
			}
		} catch {
			// no-op.
		} finally {
			if (sessionGeneration === gen) {
				hydrated = true;
				hydrationPromise = null;
			}
		}
	})();
	hydrationPromise = run;
	return run;
}

/**
 * Fetch the server unlock set, reconcile it with the local mirror, persist the
 * union, and return the unlocked pages in shelf order. Fail-soft: a missing RPC
 * / offline / null row leaves the local mirror standing. Called on the shelf's
 * mount (like fetchMyUniques).
 */
export async function fetchFieldGuideUnlocks(): Promise<FieldGuidePageId[]> {
	const gen = sessionGeneration;
	await hydrateFieldGuideCache();
	if (sessionGeneration !== gen) return unlockedPages();
	let server: string[] | null = null;
	try {
		const { rpc } = require("@/utils/rpc") as typeof import("@/utils/rpc");
		const rows = await rpc<string[]>("get_field_guide_pages");
		if (Array.isArray(rows)) server = rows;
	} catch {
		server = null;
	}
	if (sessionGeneration !== gen) return unlockedPages();
	const merged = deriveUnlockedPages(unlockedPages(), server);
	unlocked = new Set(merged);
	persistLocal();
	return merged;
}

/**
 * The client-observed encounter entry point. Idempotent + fail-soft: waits for
 * the user-scoped AsyncStorage hydration before checking membership so cold-start
 * encounters (e.g. active rituals on Barn mount) neither fire redundant unlock
 * RPCs nor clobber previously cached pages.
 */
export async function observeFieldGuide(id: FieldGuidePageId): Promise<void> {
	if (!isFieldGuidePageId(id)) return;
	if (hydrated && unlocked.has(id)) return;
	const gen = sessionGeneration;
	if (!hydrated) await hydrateFieldGuideCache();
	if (sessionGeneration !== gen || activeUserId === null) return;
	unlockFieldGuidePage(id);
}

function unlockFieldGuidePage(id: FieldGuidePageId): void {
	if (!isFieldGuidePageId(id)) return;
	if (unlocked.has(id)) return;
	unlocked.add(id);
	persistLocal();
	// Fire the server unlock — fail-soft, never awaited by the caller.
	try {
		const { rpc } = require("@/utils/rpc") as typeof import("@/utils/rpc");
		Promise.resolve(rpc("unlock_field_guide_page", { p_page: id })).catch(
			() => {}
		);
	} catch {
		// no rpc available (test env / offline) — the local mirror still stands.
	}
}

/**
 * Snouts unlocks quietly like every other Field Guide page. Keep the argument
 * for call-site compatibility; the lifetime threshold no longer controls a
 * ceremony because Field Guide discoveries no longer interrupt play.
 */
export async function observeSnouts(
	_lifetimeTickles: number | null
): Promise<void> {
	await observeFieldGuide("snouts");
}

/** Test seam: reset the mirror to a clean process. */
export function resetFieldGuideForTests(): void {
	activeUserId = undefined;
	sessionGeneration += 1;
	unlocked = new Set();
	hydrated = false;
	hydrationPromise = null;
}
