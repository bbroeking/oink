import {
  CARD_BY_ID, CARD_CATALOG, CARD_SET, COLLECTION_CATALOG, CURRENT_PACK_CARD_COUNT,
  LEGACY_FIVE_CARD_OPENING_FIXTURE, OPENING_FIXTURE,
} from "@/features/cards/data/catalog";
import {
  restoreCardAlbumSet,
  SPOOKY_SNOUTS_CATALOG,
  SPOOKY_SNOUTS_SET,
} from "@/features/cards/data/seasonalCatalog";
import { HEDGE_RUN_KIT } from "@/features/cards/domain/hedgeRun";

describe("card catalog", () => {
  it("preserves all 88 stable identities and printed source records", () => {
    expect(CARD_SET.cardCount).toBe(88);
    expect(CARD_CATALOG).toHaveLength(88);
    expect(new Set(CARD_CATALOG.map((card) => card.id)).size).toBe(88);
    expect(new Set(CARD_CATALOG.map((card) => card.number)).size).toBe(88);
    expect(CARD_BY_ID.get("mud_shovel")).toMatchObject({
      number: "019",
      name: "Mud Shovel",
      art: "assets/images/hats/mud_shovel.png",
    });
  });

  it("keeps Spooky Snouts as a separate cosmetic collection", () => {
    expect(CARD_CATALOG).toHaveLength(88);
    expect(SPOOKY_SNOUTS_CATALOG).toHaveLength(SPOOKY_SNOUTS_SET.cardCount);
    expect(SPOOKY_SNOUTS_CATALOG[0]).toMatchObject({ number: "001", setCode: "SSN", collectionKind: "cosmetic-unlock" });
    expect(SPOOKY_SNOUTS_CATALOG.at(-1)?.number).toBe(String(SPOOKY_SNOUTS_SET.cardCount).padStart(3, "0"));
    expect(COLLECTION_CATALOG).toHaveLength(88 + SPOOKY_SNOUTS_SET.cardCount);
    const hedgeIds = new Set(HEDGE_RUN_KIT.map((card) => card.cardId));
    expect(SPOOKY_SNOUTS_CATALOG.every((card) => !hedgeIds.has(card.id))).toBe(true);
    expect(restoreCardAlbumSet(undefined, SPOOKY_SNOUTS_CATALOG[0].id)).toBe("spooky");
    expect(restoreCardAlbumSet("spooky", "moon_firefly")).toBe("spooky");
    expect(restoreCardAlbumSet("bogus", "moon_firefly")).toBe("base");
    expect(SPOOKY_SNOUTS_SET.cardCount).toBe(49);
    expect(SPOOKY_SNOUTS_CATALOG.filter((card) => card.unlock?.category === "costume")).toHaveLength(11);
  });

  it("uses three existing identities and retains the legacy five-card prefix", () => {
    expect(CURRENT_PACK_CARD_COUNT).toBe(3);
    expect(OPENING_FIXTURE.map((item) => item.cardId)).toEqual([
      "firefly_swarm", "mud_shovel", "puddle_duckling",
    ]);
    expect(LEGACY_FIVE_CARD_OPENING_FIXTURE.slice(0, 3)).toEqual(OPENING_FIXTURE);
    for (const item of LEGACY_FIVE_CARD_OPENING_FIXTURE) expect(CARD_BY_ID.has(item.cardId)).toBe(true);
  });
});
