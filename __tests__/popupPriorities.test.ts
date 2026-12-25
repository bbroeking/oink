// Guards the popup precedence registry (constants/popupPriorities.ts) — the
// single table that defines global popup ordering:
//
//  Priorities are UNIQUE except any explicitly documented collision. A NEW
//  accidental collision must fail here — a silent duplicate would make
//  two popups' relative order depend on arrival timing instead of the intended
//  precedence.

import {
  POPUP_PRIORITIES,
  KNOWN_PRIORITY_COLLISIONS,
  CEREMONY_SLOT_IDS,
  type PopupSlotId,
} from "../constants/popupPriorities";

describe("popup priority registry", () => {
  test("priorities are unique except the documented collisions", () => {
    const byPriority = new Map<number, PopupSlotId[]>();
    for (const [id, pri] of Object.entries(POPUP_PRIORITIES)) {
      const bucket = byPriority.get(pri) ?? [];
      bucket.push(id as PopupSlotId);
      byPriority.set(pri, bucket);
    }
    const collisions = [...byPriority.values()]
      .filter((ids) => ids.length > 1)
      .map((ids) => [...ids].sort());
    const known = KNOWN_PRIORITY_COLLISIONS.map((c) => [...c].sort());
    expect(collisions).toEqual(known);
  });

  test("the documented collision pair really shares a priority", () => {
    for (const pair of KNOWN_PRIORITY_COLLISIONS) {
      const pris = new Set(pair.map((id) => POPUP_PRIORITIES[id]));
      expect(pris.size).toBe(1);
    }
  });

  test("ceremony set references real registry slots", () => {
    for (const id of CEREMONY_SLOT_IDS) {
      expect(POPUP_PRIORITIES).toHaveProperty(id);
    }
  });
});
