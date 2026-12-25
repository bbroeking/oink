import { resolveShopParams } from "../utils/shopNav";

// The Closet stopped being a room (the hero fitting room, 2026-09-17): the
// store is one scroll, so every old link INTO the wardrobe now lands on the
// store and scrolls down to the catalog. The Pen stopped being a room the same
// day — it is a pushed route, so a link asking for it is a redirect.
describe("resolveShopParams", () => {
	it("lands an old wardrobe link on the store, scrolled to the catalog", () => {
		expect(resolveShopParams({ view: "wardrobe" })).toEqual({
			scrollToCloset: true,
		});
	});

	it("lands the retired Collectibles link the same way", () => {
		expect(resolveShopParams({ view: "browse" })).toEqual({
			scrollToCloset: true,
		});
	});

	// The prestige-only filter was cut 2026-09-22 — the regalia's one home is
	// the Wallow rank sheet. An old link still has somewhere to land.
	it("lands an old prestige link on the plain catalog, with or without a view", () => {
		expect(
			resolveShopParams({ view: "wardrobe", filter: "prestige" }),
		).toEqual({ scrollToCloset: true });
		expect(resolveShopParams({ filter: "prestige" })).toEqual({
			scrollToCloset: true,
		});
	});

	it("sends an old Pen link out to the Pen's own route", () => {
		expect(resolveShopParams({ view: "pen" })).toEqual({
			redirect: "/pen",
			scrollToCloset: false,
		});
	});

	it("lands the store's front for daily and for the retired Trough link", () => {
		for (const view of ["daily", "trough"]) {
			expect(resolveShopParams({ view })).toEqual({
				scrollToCloset: false,
			});
		}
	});

	it("says nothing when the params say nothing", () => {
		expect(resolveShopParams({})).toBeNull();
		expect(resolveShopParams({ view: "nonsense" })).toBeNull();
	});
});
