import { GUEST_IDS, GUESTS, MEALS, type Guest, type Guestbook } from "./model";
import { FAIR_TITLES, guestName } from "./picnic";

// A visit number selects the next page. Skipping a day or starting a new
// Fair week never changes the sequence. Nothing private goes in a visit RPC.
const STORIES = {
	pip: [
		"We ate under the gate. Rosie saved me the shady spot.",
		"I brought my own plate today. It’s a leaf from the big oak.",
		"A gust took my plate halfway across the pond. I went with it.",
		"Rosie made me a sail out of her napkin. We tried it after lunch.",
		"I made you a boat too. We raced the ducks all the way home.",
	],
	hazel: [
		"I know I left an acorn here. Would you mind lifting your lunch?",
		"Found it! Well, I found a little twig with two leaves.",
		"I tied a bow on my twig so the mower would go around it.",
		"A sparrow sat on my tree today. It bent all the way over.",
		"Next time, let’s eat under my oak. Bring the sparrow a plate.",
	],
	moss: [
		"By the time I got here, my lunch had a tiny hat to keep it warm.",
		"I set out yesterday. Today I was early enough to lay the table.",
		"We ran out of tables. My shell did just fine until I sneezed.",
		"We tried again with a little tablecloth. Only one pea rolled away.",
		"Rosie calls me the picnic wagon now. Hop on. I know a shortcut.",
	],
	luna: [
		"I thought we had two moons tonight. One was floating in my tea.",
		"I brought a bigger cup. Now I can see three stars in there too.",
		"I tried to show Rosie. She drank the whole sky in one gulp.",
		"We filled the birdbath. Even the tiniest owl could see the moon.",
		"Tonight I saw your face beside the moon. My two favorite sights.",
	],
	fern: [
		"Did you hear the pond sing? That was me, practicing under a lily pad.",
		"The crickets joined in. We only know the same three notes.",
		"Rosie tapped her spoon on a cup. Now we have a drummer.",
		"We played our first concert. One duck asked for a quieter song.",
		"We wrote the duck a lullaby. She fell asleep before the last note.",
	],
	bramble: [
		"I picked up a red leaf on the way here. It’s still on my back.",
		"Rosie counted six yellow leaves and a tiny mitten in my prickles.",
		"Pip claimed the mitten. He brought us a long spool of string.",
		"We strung the leaves from the barn to the gate. One gap left.",
		"Your red leaf fit perfectly. Now the whole path dances in the wind.",
	],
	dot: [
		"Rosie tried to count my spots. I kept turning around to help.",
		"We found one extra spot. It was a crumb from my lunch.",
		"Luna drew my spots on a napkin and called it a constellation.",
		"We held the napkin up to the sky. There I was, right above the barn.",
		"If you get lost, follow my white spots. They lead straight to our table.",
	],
	ash: [
		"I dug a little pantry under our table. Please mind the step.",
		"It’s cool down here. I saved the last berry for a pie.",
		"The oven needs a chimney. I hope nobody’s sitting on that stump.",
		"Good news! The stump smells like warm pie. So does the whole meadow.",
		"We opened a bakery under the stump. You ate the first slice.",
	],
	maple: [
		"My tail made a huge shadow on the barn. Pip thought it was a bear.",
		"We put a lantern behind my tail. This time I made a whale.",
		"Pip made a little boat with his ears. The whale followed it home.",
		"The whole farm came to our shadow play. Even the fireflies stayed still.",
		"You held up two little hooves. A dragon flew across the barn.",
	],
} as const satisfies Record<Guest, readonly [string, string, string, string, string]>;

export const NOTES_PER_GUEST = STORIES.pip.length;
const TOTAL = GUEST_IDS.length * NOTES_PER_GUEST;

export function guestNotes(guest: Guest, visits: number) {
	return STORIES[guest].slice(0, Math.max(0, visits));
}

export function guestMeal(guest: Guest) {
	return MEALS.find((meal) => GUESTS[meal].some((id) => id === guest))!;
}

export function guestbookProgress({ visits }: Guestbook) {
	const met = GUEST_IDS.filter((id) => visits[id] > 0).length;
	const count = GUEST_IDS.reduce((sum, id) => sum + Math.min(visits[id], NOTES_PER_GUEST), 0);
	if (met < 3) return { met, count, target: 3, goal: FAIR_TITLES.fair_host };
	if (met < GUEST_IDS.length) return { met, count, target: GUEST_IDS.length, goal: FAIR_TITLES.friend_of_the_valley };
	return { met, count, target: TOTAL, goal: count < TOTAL ? FAIR_TITLES.keeper_of_the_guestbook : null };
}

/** Show what the next meal can earn. Only the server receipt announces an award. */
export function nextNote(book: Guestbook, guest: Guest) {
	const visits = book.visits[guest];
	if (visits >= NOTES_PER_GUEST) return "Story complete · Counts for this week’s ribbon";
	const { goal, count, met, target } = guestbookProgress(book);
	const milestone = met === GUEST_IDS.length ? count + 1 === target : !visits && met + 1 === target;
	if (milestone) return `Next title · ${goal}`;
	return visits ? `Next note · ${visits + 1} of ${NOTES_PER_GUEST}` : `First note from ${guestName(guest)}`;
}
