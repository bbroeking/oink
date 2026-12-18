// Out Looking: the board, the how-to, the line under each seat and the result
// detail. Rules: multiplayer/games/out_looking/rules.ts (README beside it).
// The seat strip is compact because the board stages the pigs itself: they
// wait in the yard, walk out to the places, and meet there.

import type { GameUI } from "../../types";
import { out_looking, type OlView } from "@/multiplayer/games/out_looking/rules";
import { OutLookingBoard } from "./Board";
import { OutLookingResult } from "./ResultDetail";
import { BEAT_AT, seatStatusLine } from "./model";

export const outLookingUi: GameUI<OlView> = {
	id: "out_looking",
	Board: OutLookingBoard,
	howTo: {
		sentence: out_looking.tagline,
		// Every rule a first game needs (fun audit 2026-10-07): up to one find
		// when pigs meet, today's line decides who takes which, the line moves,
		// finds weigh different amounts, and hearts only break a tie at three
		// or four pigs (at two, both pigs always earn them together).
		steps: [
			"Every day, pick one place for your pig. Everyone picks at once, and a pick is final.",
			"Alone, your pig takes the whole pile. Pigs who meet take up to one find each, oldest first, in today's line, and each gets a heart. The line moves every day.",
			"Every pile grows by one each night, but a pile taken whole rests a night. Finds weigh different amounts: the heaviest pouch after the last day wins. With three or four pigs, hearts break a tie.",
		],
	},
	seatStatus: (view, seat) => seatStatusLine(view.weights[seat] ?? 0, view.hearts[seat] ?? 0),
	ResultDetail: OutLookingResult,
	// The result sheet waits for the last day's reveal to play out.
	resultDelayMs: BEAT_AT.done,
	seatStrip: "compact",
	// The board fits the height it is given: the picks and the Send button are
	// pinned at its foot, and the yard scales into what is left (./layout.ts).
	fillsHeight: true,
};
