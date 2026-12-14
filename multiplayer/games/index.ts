// The game registry: every matchmade game the server runs and the app can
// draw. Adding a game = one rules module under ./<id>/rules.ts, one line here,
// one board under components/play/games/<id>/ (registered in
// components/play/gameUi.ts), and its art in components/play/playArt.ts.
// The server's welcome catalog is built from this list (minus anything
// switched off in app_settings.multiplayer.games).

import type { AnyGame, GameId } from "../types";
import { rootle } from "./rootle/rules";
import { fence_the_pen } from "./fence_the_pen/rules";
import { mud_volley } from "./mud_volley/rules";
import { snout_says } from "./snout_says/rules";
import { out_looking } from "./out_looking/rules";

// ── What the tables offer right now ──────────────────────────────────────────
// A rules module declares everything its rules support, and its suite tests
// all of it. What a pig can start right now is narrower, and it is set here
// and only here: the server's catalog, matchmaker, invites and rematches, and
// the app's hub, invite sheet and Practice all read GAMES, so this block is
// the whole switch (the room engine refuses anything else). Nothing in it
// changes a rule, so no rulesVersion moves when it changes, and a table that
// is already running plays on as it was.

/**
 * By post (the async pace) rests for these games until their clocks fit one
 * move a day (fun audit 2026-10-07, "Before anyone plays"). The async rules
 * stay in each module, tested. Take a game out of this list to offer it by
 * post again.
 */
export const BY_POST_RESTING: readonly GameId[] = ["rootle", "fence_the_pen", "mud_volley", "snout_says", "out_looking"];

/**
 * Seat caps tighter than the rules allow. Fence the Pen is two pigs for now:
 * at three and four, who wins is mostly seat order and kingmaking (fun audit
 * 2026-10-07). Delete the entry to offer the rules' full range again.
 */
export const SEAT_CAPS: Readonly<Partial<Record<GameId, number>>> = { fence_the_pen: 2 };

/** A game as the tables offer it: its rules, narrowed by the switches above.
 *  A game the switches leave alone is served as the rules module wrote it. */
export function offered<G extends AnyGame>(game: G): G {
	const paces = BY_POST_RESTING.includes(game.id) ? game.paces.filter((p) => p !== "async") : game.paces;
	const cap = SEAT_CAPS[game.id];
	const max = cap === undefined ? game.seats.max : Math.max(game.seats.min, Math.min(game.seats.max, cap));
	if (paces.length === game.paces.length && max === game.seats.max) return game;
	return { ...game, paces, seats: { min: game.seats.min, max } };
}

export const GAMES: Record<GameId, AnyGame> = {
	rootle: offered(rootle),
	fence_the_pen: offered(fence_the_pen),
	mud_volley: offered(mud_volley),
	snout_says: offered(snout_says),
	out_looking: offered(out_looking),
};

export const GAME_IDS: GameId[] = Object.keys(GAMES) as GameId[];

export function getGame(id: string): AnyGame | null {
	return Object.hasOwn(GAMES, id) ? GAMES[id as GameId] : null;
}
