// FindMark — every Snout Deep find wears its own painted mark (assets/images/
// glyphs/dig, through the Glyph registry), never a borrowed glyph and never an
// emoji. Truffles keep the receipt's truffle glyph, Pass XP the sparkle, a
// stone the hand-cut pebble; the junk keepsake wears its variant.
jest.mock("../utils/log", () => ({ log: { error: jest.fn(), info: jest.fn(), warn: jest.fn() } }));

import fs from "node:fs";
import path from "node:path";
import { findMarkGlyph } from "../components/mudwar/FindMark";
import type { DigFindKind } from "../constants/dig";

const PAINTED: Record<Exclude<DigFindKind, "junk" | "stone" | "truffle_d" | "truffle_l">, string> = {
  boom: "digBoom",
  pouch: "digPouch",
  apple: "digApple",
  shimmer: "digShimmer",
  acorn: "digAcorn",
  tea: "digTea",
  scroll: "digScroll",
  relic: "digRelic",
  furnishing: "digFurnishing",
  bow: "digBow",
  charm: "digCharm",
};

describe("FindMark", () => {
  test("every thing resolves to its painted mark", () => {
    for (const [kind, glyph] of Object.entries(PAINTED)) {
      expect(findMarkGlyph(kind as DigFindKind)).toBe(glyph);
    }
  });

  test("the junk keepsake wears its variant; no variant is the boot", () => {
    expect(findMarkGlyph("junk", "boot")).toBe("digBoot");
    expect(findMarkGlyph("junk", "horseshoe")).toBe("digHorseshoe");
    expect(findMarkGlyph("junk", "cap")).toBe("digCap");
    expect(findMarkGlyph("junk")).toBe("digBoot");
    expect(findMarkGlyph("junk", "nonsense")).toBe("digBoot");
  });

  test("truffles keep the truffle glyph, XP the sparkle, a stone is the pebble", () => {
    expect(findMarkGlyph("truffle_d")).toBe("truffle");
    expect(findMarkGlyph("truffle_l")).toBe("truffle");
    expect(findMarkGlyph("truffles")).toBe("truffle");
    expect(findMarkGlyph("xp")).toBe("sparkle");
    expect(findMarkGlyph("stone")).toBeNull();
  });

  test("the painted files exist and are registered in the Glyph registry", () => {
    const root = path.resolve(__dirname, "..");
    const glyph = fs.readFileSync(path.join(root, "components/ui/Glyph.tsx"), "utf8");
    for (const file of ["boom", "pouch", "apple", "boot", "horseshoe", "cap", "shimmer", "acorn", "tea", "scroll", "relic", "furnishing", "bow", "charm", "bag"]) {
      expect(fs.existsSync(path.join(root, "assets/images/glyphs/dig", `${file}.png`))).toBe(true);
      expect(glyph).toContain(`glyphs/dig/${file}.png`);
    }
  });
});
