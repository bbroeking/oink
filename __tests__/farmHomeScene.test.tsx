import React from "react";
import { Animated, View } from "react-native";
import TestRenderer, { act } from "react-test-renderer";
import { SafeAreaProvider } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { PopupQueueProvider, POPUP_HANDOFF_GAP_MS } from "@/components/ui";
import { MotionPolicyProvider } from "@/hooks/useMotionPolicy";
import { FarmHomeScene } from "@/components/FarmHomeScene";
import { useFarm } from "@/hooks/useFarm";
import { transitionKey } from "@/utils/season2Finale";
import starter from "@/testdata/season3Farm.json";
import book from "@/testdata/season3Guestbook.json";

const mockRpc = jest.fn();
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
jest.mock("expo-video", () => ({ VideoView: "VideoView", useVideoPlayer: jest.fn() }));
jest.mock("@/utils/rpc", () => ({ rpcAction: (...args: unknown[]) => mockRpc(...args), rpc: async () => null }));
jest.mock("@/utils/supabase", () => ({ supabase: {} }));

const metrics = { frame: { x: 0, y: 0, width: 375, height: 667 }, insets: { top: 20, left: 0, right: 0, bottom: 0 } };
let view: TestRenderer.ReactTestRenderer;
let live: ReturnType<typeof useFarm>;
function Home({ equipped = false }: { equipped?: boolean }) {
	const controller = useFarm("sprout", true);
	React.useLayoutEffect(() => { live = controller; });
	return <FarmHomeScene userId="sprout" controller={controller} focused equippedScenery={equipped}
		enterBarn={() => mockPush("/barn")} pig={<View testID="actual-greeter" />} />;
}
async function mount(farm: unknown = starter, equipped = false, reduced = true) {
	mockRpc.mockResolvedValueOnce(farm ? { ok: true, farm } : { ok: false, reason: "inactive" });
	view = TestRenderer.create(
		<SafeAreaProvider initialMetrics={metrics}>
			<MotionPolicyProvider reduceMotion={reduced}><PopupQueueProvider><Home equipped={equipped} /></PopupQueueProvider></MotionPolicyProvider>
		</SafeAreaProvider>,
	);
	await act(async () => {});
}
const find = (id: string) => view.root.findByProps({ testID: id });
const has = (id: string) => view.root.findAllByProps({ testID: id }).length > 0;
const text = () => JSON.stringify(view.toJSON());
async function press(id: string) {
	const control = view.root.findAllByProps({ testID: id }).find((node) => typeof node.props.onPress === "function")!;
	expect(control.props.disabled).not.toBe(true);
	await act(async () => { control.props.onPress(); });
}
async function closeSheet() {
	await act(async () => { find("farm-sheet").props.onRequestClose(); });
	await act(async () => { jest.advanceTimersByTime(POPUP_HANDOFF_GAP_MS); });
}

const harvested = {
	...starter, revision: 1, beds: {}, harvests: 1, harvests_today: 1,
	stock: { ...starter.stock, clover: 4, seeds: 2 },
};

const firstPicnic = {
	...harvested, revision: 2, stock: { ...harvested.stock, clover: 1 },
	fair: { today: true, best: 1, entries: 1 },
	heirlooms: { ...starter.heirlooms, ribbon: true },
	guestbook: {
		...book, plan: "moonberry", last: "pip", visits: { ...book.visits, pip: 1 },
		offers: { ...book.offers, clover: "hazel" }, reopens_at: "2027-02-02T00:00:00Z",
	},
};

beforeEach(async () => {
	jest.useFakeTimers();
	mockRpc.mockReset().mockResolvedValue({ ok: false, reason: "network" });
	mockPush.mockClear();
	await AsyncStorage.setItem(transitionKey("sprout"), "1");
});
afterEach(() => {
	if (view) act(() => view.unmount());
	jest.useRealTimers();
});

test("no farm controls mount while the season is dark", async () => {
	await mount(null);
	expect(has("farm-book")).toBe(false);
	expect(has("farm-clover")).toBe(false);
});

test("the last picnic can be served and reread without promising another guest or title", async () => {
	const season_ends_at = "2027-02-02T00:00:00Z";
	await mount({ ...harvested, guestbook: book, season_ends_at });
	await press("farm-next");
	expect(text()).toContain("Last picnic");
	await press("farm-guestbook");
	expect(text()).not.toContain("Next title");
	expect(view.root.findByProps({ accessibilityLabel: "Different guests" }).props.accessibilityValue)
		.toEqual({ min: 0, max: 9, now: 0 });
	await closeSheet();
	await press("farm-next");
	mockRpc.mockResolvedValueOnce({
		ok: true, farm: { ...firstPicnic, season_ends_at, guestbook: { ...firstPicnic.guestbook, reopens_at: null } },
		receipt: { guest: "pip", visits: 1, entries: 1, xp: 5, title: null },
	});
	await press("farm-enter");
	expect(text()).toContain("Pip signed");
	expect(text()).toContain("last picnic of the season");
	expect(text()).toContain("blue ribbon");
	expect(has("farm-enter")).toBe(false);
	expect(has("farm-change-guest")).toBe(false);
	expect(has("farm-spare")).toBe(false);
	await closeSheet();
	expect(find("farm-next").props.accessibilityLabel).toMatch(/guestbook/i);
	await press("farm-next");
	await press("farm-guestbook");
	expect(text()).not.toContain("Meet me");
	expect(text()).toContain("1/9");
	await press("farm-page-pip");
	expect(text()).toContain("We ate under the gate");
	expect(text()).not.toContain("Choose a guest");
	expect(text()).not.toContain("next note");
	await closeSheet();
	await press("farm-clover");
	expect(has("farm-next-picnic")).toBe(false);
});

test("a late planting explains how tickles can bring the harvest inside the season", async () => {
	const season_ends_at = "2027-02-01T16:00:00Z";
	await mount({ ...harvested, season_ends_at, stock: starter.stock, guestbook: book });
	await press("farm-next");
	expect(text()).toContain("at least 1 tickle");
	await press("farm-compost");
	expect(text()).not.toContain("at least 1 tickle");
	await press("farm-compost");
	mockRpc.mockResolvedValueOnce({ ok: true, farm: {
		...harvested, season_ends_at, revision: 2, stock: starter.stock, guestbook: book,
		beds: { clover: { planted_at: starter.server_now, ready_at: season_ends_at, composted: false } },
	}, receipt: { crop: "clover", ready_at: season_ends_at } });
	await press("farm-plant");
	expect(text()).toContain("at least 1 tickle");
	await closeSheet();
	expect(find("farm-next").props.accessibilityLabel).toMatch(/Tickle to grow/);
});

test("Home names a guest, leads through the first harvest and serves exactly one picnic without a tickle", async () => {
	await mount({ ...starter, guestbook: book });
	expect(find("farm-next").props.accessibilityLabel).toMatch(/Pip.*Harvest Clover/);
	await press("farm-next");
	const picking = find("farm-sheet").props.contentKey;
	expect(text()).toContain("3 Lunches");
	const picked = { ...harvested, guestbook: book, stock: { ...harvested.stock, clover: 3 } };
	mockRpc.mockResolvedValueOnce({ ok: true, farm: picked, receipt: { crop: "clover", amount: 3, xp: 3 } });
	await press("farm-gather");
	expect(find("farm-sheet").props.contentKey).not.toBe(picking);
	await press("farm-next-picnic");
	expect(find("farm-enter").props.accessibilityLabel).toMatch(/Pip.*3 Lunches/);
	mockRpc.mockResolvedValueOnce({
		ok: true, farm: { ...firstPicnic, stock: { ...firstPicnic.stock, clover: 0 } },
		receipt: { guest: "pip", visits: 1, entries: 1, xp: 5, title: null },
	});
	await press("farm-enter");
	expect(mockRpc).toHaveBeenLastCalledWith("farm_action", {
		p_action: "enter", p_revision: 1, p_args: { guest: "pip" },
	});
	expect(text()).toContain("Pip signed");
	expect(text()).toContain("+5 XP");
	expect(has("farm-guest-pip")).toBe(true);
	expect(has("farm-enter")).toBe(false);
	await press("farm-prepare");
	expect(text()).toContain("Luna");
	expect(has("farm-plant")).toBe(true);
	expect(mockRpc).toHaveBeenCalledTimes(3);
});

test("equipped outdoor scenery stays visible under working beds and a real Barn entrance", async () => {
	await mount(starter, true);
	expect(has("farm-painting")).toBe(false);
	expect(has("farm-soil-clover")).toBe(true);
	expect(has("farm-soil-moonberry")).toBe(true);
	await press("farm-barn-door");
	expect(mockPush).toHaveBeenCalledWith("/barn");
	await press("farm-clover");
	expect(has("farm-gather")).toBe(true);
});

test("the first harvest uses the accessible rhythm, credits the receipt and opens both planting choices", async () => {
	await mount();
	expect(has("farm-painting")).toBe(true);
	expect(has("farm-soil-clover")).toBe(false);
	expect(has("actual-greeter")).toBe(true);
	expect(find("farm-moonberry").props.accessibilityLabel).toMatch(/locked/i);
	await press("farm-clover");
	expect(text()).toContain("3 Lunches");
	await press("farm-beat-0");
	await press("farm-beat-1");
	expect(mockRpc).toHaveBeenCalledTimes(1);
	mockRpc.mockResolvedValueOnce({ ok: true, farm: harvested, receipt: { crop: "clover", amount: 4, bonus: true, xp: 3 } });
	await press("farm-beat-2");
	expect(mockRpc).toHaveBeenLastCalledWith("farm_action", {
		p_action: "harvest", p_revision: 0, p_args: { crop: "clover", beats: ["left", "right", "up"] },
	});
	expect(text()).toMatch(/4 Lunches.*3 XP/);
	await press("farm-compost");
	expect(text()).toContain("2h");
	mockRpc.mockResolvedValueOnce({ ok: true, farm: {
		...harvested, revision: 2, stock: { ...harvested.stock, compost: 0, seeds: 1 },
		beds: { clover: { planted_at: starter.server_now, ready_at: "2027-02-01T14:00:00Z", composted: true } },
	}, receipt: { crop: "clover", ready_at: "2027-02-01T14:00:00Z" } });
	await press("farm-plant");
	expect(mockRpc).toHaveBeenLastCalledWith("farm_action", {
		p_action: "plant", p_revision: 1, p_args: { crop: "clover", compost: true },
	});
	expect(text()).toContain("10 minutes");
	await closeSheet();
	await press("farm-moonberry");
	expect(find("farm-plant").props.disabled).toBeFalsy();
	expect(text()).toContain("8h");
});

test.each([false, true])("a harvest beat respects reduced motion (%s) without changing progress or spending", async (reduced) => {
	await mount(starter, false, reduced);
	await press("farm-clover");
	const spring = jest.spyOn(Animated, "spring");
	try {
		await press("farm-beat-0");
		expect(text()).toContain("Step 2 of 3");
		expect(spring.mock.calls.some(([value]) => value instanceof Animated.ValueXY)).toBe(!reduced);
		expect(mockRpc).toHaveBeenCalledTimes(1);
	} finally {
		spring.mockRestore();
	}
});

test("gathering without swipes always works, and a failed spend never creates a prize", async () => {
	await mount();
	await press("farm-clover");
	mockRpc.mockResolvedValueOnce({ ok: false, reason: "stale", farm: starter });
	await press("farm-gather");
	expect(mockRpc).toHaveBeenLastCalledWith("farm_action", {
		p_action: "harvest", p_revision: 0, p_args: { crop: "clover", beats: [] },
	});
	expect(text()).toContain("farm changed");
	expect(text()).not.toContain("+3 XP");
	expect(has("farm-gather")).toBe(true);
});

test("an empty basket cannot pay out, then a timed basket credits only the acknowledged amount", async () => {
	await mount();
	await press("farm-basket");
	expect(find("farm-collect").props.disabled).toBe(true);
	await closeSheet();
	await act(async () => { jest.setSystemTime(Date.now() + 4 * 3600_000); jest.advanceTimersByTime(1000); });
	await press("farm-basket");
	mockRpc.mockResolvedValueOnce({ ok: true, farm: { ...starter, revision: 1 }, receipt: { amount: 1 } });
	await press("farm-collect");
	expect(mockRpc).toHaveBeenLastCalledWith("farm_action", { p_action: "collect", p_revision: 0, p_args: {} });
	expect(text()).toContain("+1 Compost");
});

test("a one-time companion requires real stock and appears on the farm after the spend", async () => {
	const rich = { ...harvested, stock: { ...harvested.stock, clover: 6 } };
	await mount(rich);
	await press("farm-book");
	await press("farm-open-yard");
	expect(find("farm-buy-glasshouse").props.disabled).toBe(true);
	mockRpc.mockResolvedValueOnce({ ok: true, receipt: { item: "duckling" }, farm: {
		...rich, revision: 2, stock: { ...rich.stock, clover: 0 }, improvements: { ...rich.improvements, duckling: true },
	} });
	await press("farm-buy-duckling");
	expect(mockRpc).toHaveBeenLastCalledWith("farm_action", {
		p_action: "improve", p_revision: 1, p_args: { item: "duckling" },
	});
	expect(has("farm-resident-duckling")).toBe(true);
	expect(has("farm-buy-duckling")).toBe(false);
});

const fullStock = { ...harvested, stock: { ...harvested.stock, clover: 15, moonberry: 9 } };
const pip = { id: "00000000-0000-0000-0000-000000000bbb", name: "Pip" };

test("the last crate advances the whole valley, debits one good and disables further donations", async () => {
	const farm = { ...fullStock, valley: { mine: 2, today: 2, total: 71 } };
	await mount(farm);
	await press("farm-book");
	await press("farm-open-projects");
	expect(text()).toContain("Fairground lights");
	mockRpc.mockResolvedValueOnce({ ok: true, receipt: { crop: "moonberry", total: 72 },
		farm: { ...farm, revision: 2, valley: { mine: 3, today: 3, total: 72 },
			stock: { ...farm.stock, moonberry: 6 }, heirlooms: { ...farm.heirlooms, bunting: true } } });
	await press("farm-give-moonberry");
	expect(mockRpc).toHaveBeenLastCalledWith("farm_action", {
		p_action: "contribute", p_args: { crop: "moonberry" }, p_revision: 1,
	});
	expect(text()).toContain("Crate 72 delivered");
	expect(has("farm-give-clover")).toBe(false);
	expect(text()).toContain("All three projects");
});

test("entering the Fair unlocks a ribbon without granting the other heirlooms", async () => {
	await mount(fullStock);
	await press("farm-book");
	await press("farm-open-fair");
	const won = { ...fullStock, revision: 2, fair: { today: true, best: 1, entries: 1 },
		heirlooms: { ...starter.heirlooms, ribbon: true }, stock: { ...fullStock.stock, clover: 13, moonberry: 8 } };
	mockRpc.mockResolvedValueOnce({ ok: true, farm: won, receipt: { entries: 1, xp: 5 } });
	await press("farm-enter");
	expect(text()).toContain("+5 XP");
	expect(text()).toMatch(/blue ribbon/i);
	expect(has("farm-rosette-blue")).toBe(true);
	expect(find("farm-enter").props.disabled).toBe(true);
	await press("farm-back");
	await press("farm-open-heirlooms");
	expect(has("farm-display-jam")).toBe(false);
	expect(has("farm-display-bunting")).toBe(false);
	mockRpc.mockResolvedValueOnce({ ok: true, receipt: { item: "ribbon" }, farm: { ...won, revision: 3, decoration: "ribbon" } });
	await press("farm-display-ribbon");
	expect(mockRpc).toHaveBeenLastCalledWith("farm_action", { p_action: "decorate", p_revision: 2, p_args: { item: "ribbon" } });
	expect(has("farm-resident-ribbon")).toBe(true);
	mockRpc.mockResolvedValueOnce({ ok: true, receipt: { item: "none" }, farm: { ...won, revision: 4 } });
	await press("farm-display-none");
	expect(has("farm-resident-ribbon")).toBe(false);
});

test("a new Fair week can show a blue ribbon while the yard still displays gold", async () => {
	await mount({ ...fullStock, fair: { entries: 1, best: 5, today: true },
		heirlooms: { ...starter.heirlooms, ribbon: true }, decoration: "ribbon" });
	expect(has("farm-rosette-gold")).toBe(true);
	await press("farm-book");
	await press("farm-open-fair");
	expect(has("farm-rosette-blue")).toBe(true);
	expect(has("farm-rosette-gold")).toBe(true);
});

test("visits are opt-in, rechecked when a guest arrives, and never offer host actions", async () => {
	await mount(fullStock);
	await press("farm-book");
	mockRpc.mockResolvedValueOnce({ ok: true, neighbors: [pip] });
	await press("farm-open-friends");
	expect(find("farm-sharing").props.value).toBe(false);
	expect(mockRpc).toHaveBeenLastCalledWith("farm_neighbors");
	mockRpc.mockResolvedValueOnce({ ok: true, receipt: { sharing: true }, farm: { ...fullStock, revision: 2, sharing: true } });
	await act(async () => { find("farm-sharing").props.onValueChange(true); });
	expect(mockRpc).toHaveBeenLastCalledWith("farm_action", { p_action: "share", p_args: { enabled: true }, p_revision: 1 });
	expect(find("farm-sharing").props.value).toBe(true);
	expect(text()).toContain("Friends can now visit.");
	mockRpc.mockResolvedValueOnce({ ok: true, visit: {
		name: "Pip", beds: { clover: "ready", moonberry: "growing" }, improvements: { ...starter.improvements, rabbit: true },
		decoration: "ribbon", ribbon: "silver", stock: { clover: 12345678 },
	} });
	await press(`farm-visit-${pip.id}`);
	expect(mockRpc).toHaveBeenLastCalledWith("farm_visit", { p_host: pip.id });
	expect(text()).toContain("Pip’s farm");
	expect(text()).not.toContain("Friends can now visit.");
	expect(has("farm-rosette-silver")).toBe(true);
	expect(text()).toContain("Moonberry is growing");
	expect(text()).not.toContain("12345678");
	expect(has("farm-gather")).toBe(false);
	expect(has("farm-sharing")).toBe(false);
	mockRpc.mockResolvedValueOnce({ ok: true, neighbors: [pip] });
	await press("farm-leave-visit");
	mockRpc.mockResolvedValueOnce({ ok: false, reason: "unavailable" });
	await press(`farm-visit-${pip.id}`);
	expect(text()).toContain("This farm is closed");
	expect(text()).not.toContain("Moonberry is growing");
	expect(mockRpc.mock.calls.filter(([method]) => method === "farm_action")).toHaveLength(1);
});

test("the pass shortcut waits for the native sheet to finish dismissing", async () => {
	await mount();
	await press("farm-book");
	await press("farm-pass");
	expect(mockPush).not.toHaveBeenCalled();
	await act(async () => { jest.advanceTimersByTime(POPUP_HANDOFF_GAP_MS); });
	expect(mockPush).toHaveBeenCalledWith({ pathname: "/(tabs)/season", params: { panel: "pass" } });
});

test("a growing bed shows a local return time and lets the player start the other crop without spending a tickle", async () => {
	const ready = "2027-02-01T18:00:00Z";
	const growing = { ...firstPicnic, revision: 3, beds: {
		moonberry: { planted_at: starter.server_now, ready_at: ready, composted: true },
	}, stock: { ...firstPicnic.stock, compost: 0 } };
	await mount(growing);
	await press("farm-moonberry");
	const harvestTime = new Date(ready).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
	expect(text()).toContain(harvestTime);
	expect(text()).toContain("6 Moonberries");
	await press("farm-other-bed");
	expect(text()).toContain("Plant Clover");
	expect(has("farm-plant")).toBe(true);
	expect(find("farm-compost").props.disabled).toBe(true);
	expect(mockRpc).toHaveBeenCalledTimes(1);
	mockRpc.mockResolvedValueOnce({ ok: true, receipt: { crop: "clover" }, farm: {
		...growing, revision: 4, beds: { ...growing.beds, clover: {
			planted_at: starter.server_now, ready_at: "2027-02-01T16:00:00Z", composted: false,
		} },
	} });
	await press("farm-plant");
	expect(mockRpc).toHaveBeenLastCalledWith("farm_action", {
		p_action: "plant", p_revision: 3, p_args: { crop: "clover", compost: false },
	});
	await press("farm-return-home");
	expect(has("farm-plant")).toBe(false);
	expect(has("farm-next")).toBe(true);
});

test("planning a different meal saves a guest for later, charges nothing, and survives days away", async () => {
	await mount(firstPicnic);
	await press("farm-book");
	await press("farm-open-fair");
	await press("farm-change-guest");
	expect(text()).toContain("Hazel");
	expect(text()).toContain("Luna");
	expect(text()).toContain("Dot");
	expect(text()).toContain("2 Lunches + 1 Moonberry");
	expect(has("farm-plan-pip")).toBe(false);
	const planned = { ...firstPicnic, revision: 3, guestbook: { ...firstPicnic.guestbook, plan: "mixed" } };
	mockRpc.mockResolvedValueOnce({ ok: true, farm: planned, receipt: { guest: "dot" } });
	await press("farm-plan-dot");
	expect(mockRpc).toHaveBeenLastCalledWith("farm_action", {
		p_action: "plan", p_revision: 2, p_args: { guest: "dot" },
	});
	expect(text()).toContain("Dot’s picnic");
	expect(has("farm-enter")).toBe(false);
	expect(mockRpc).toHaveBeenCalledTimes(2);
	await closeSheet();
	act(() => view.unmount());
	const ripe = { ...starter.beds.clover, ready_at: "2027-02-01T18:00:00Z" };
	const back = { ...planned, server_now: "2027-02-09T08:00:00Z", beds: { clover: ripe, moonberry: ripe },
		guestbook: { ...planned.guestbook, reopens_at: null }, fair: { today: false, best: 1, entries: 0 } };
	await mount(back);
	expect(find("farm-next").props.accessibilityLabel).toMatch(/Dot.*Harvest Clover/);
	await press("farm-next");
	const lunches = { ...back, revision: 4, beds: { moonberry: ripe }, stock: { ...back.stock, clover: 4 } };
	mockRpc.mockResolvedValueOnce({ ok: true, farm: lunches, receipt: { crop: "clover", amount: 3, xp: 3 } });
	await press("farm-gather");
	await press("farm-next-ingredient");
	expect(text()).toContain("Gather 5 Moonberries now");
	const meal = { ...lunches, revision: 5, beds: {}, stock: { ...lunches.stock, moonberry: 5 } };
	mockRpc.mockResolvedValueOnce({ ok: true, farm: meal, receipt: { crop: "moonberry", amount: 5, xp: 3 } });
	await press("farm-gather");
	await press("farm-next-picnic");
	expect(find("farm-enter").props.accessibilityLabel).toMatch(/Dot.*2 Lunches.*1 Moonberry/);
});

test("a plan that loses a race does not confirm the wrong guest or spend anything", async () => {
	await mount(firstPicnic);
	await press("farm-book");
	await press("farm-open-fair");
	await press("farm-change-guest");
	mockRpc.mockResolvedValueOnce({ ok: false, reason: "stale", farm: { ...firstPicnic, revision: 3 } });
	await press("farm-plan-dot");
	expect(text()).toContain("farm changed");
	expect(has("farm-plan-dot")).toBe(true);
	expect(text()).not.toContain("signed your guestbook");
	expect(mockRpc).toHaveBeenCalledTimes(2);
});

test("a returning guest leaves a new page and the signed pages stay readable after the Fair resets", async () => {
	const dot = { ...firstPicnic, guestbook: { ...firstPicnic.guestbook, last: "dot",
		visits: { ...book.visits, dot: 2 }, offers: { ...book.offers, mixed: "maple" } } };
	await mount(dot);
	await press("farm-guest-dot");
	expect(text()).toContain("count my spots");
	expect(text()).toContain("crumb");
	expect(text()).not.toContain("constellation");
	await press("farm-back");
	expect(text()).toContain("Fair Host");
	await press("farm-page-pip");
	expect(text()).not.toContain("shady spot");
	expect(text()).toContain("3 Lunches");
	await press("farm-back");
	await press("farm-back");
	expect(has("farm-rosette-blue")).toBe(true);
	expect(text()).toContain("crumb");
	expect(text()).not.toContain("shady spot");
	await press("farm-guestbook");
	expect(has("farm-page-dot")).toBe(true);
	await closeSheet();
	act(() => view.unmount());
	await mount({ ...dot, fair: { today: false, best: 1, entries: 0 },
		guestbook: { ...dot.guestbook, reopens_at: null } });
	expect(live.farm?.fair.entries).toBe(0);
	await press("farm-guest-dot");
	expect(text()).toContain("count my spots");
	expect(text()).toContain("crumb");
});

test("a late arrival can earn bunting once after the valley has finished, without adding a 73rd crate", async () => {
	const late = { ...harvested, guestbook: book, valley: { today: 0, mine: 0, total: 72 } };
	await mount(late);
	await press("farm-book");
	await press("farm-open-projects");
	expect(has("farm-give-clover")).toBe(false);
	expect(find("farm-supply-moonberry").props.disabled).toBe(true);
	mockRpc.mockResolvedValueOnce({
		ok: true, farm: { ...late, revision: 2, stock: { ...late.stock, clover: 1 },
			heirlooms: { ...late.heirlooms, bunting: true } },
		receipt: { crop: "clover", item: "bunting" },
	});
	await press("farm-supply-clover");
	expect(mockRpc).toHaveBeenLastCalledWith("farm_action", {
		p_action: "supply", p_revision: 1, p_args: { crop: "clover" },
	});
	expect(text()).toContain("earned Bridge bunting");
	expect(text()).toContain("72 crates");
	expect(has("farm-supply-clover")).toBe(false);
	await press("farm-see-bunting");
	expect(has("farm-display-bunting")).toBe(true);
});

test("the last note previews its title, then reveals the final page only after serving", async () => {
	const visits = { pip: 5, luna: 5, dot: 5, fern: 5, moss: 5, hazel: 5, ash: 5, maple: 5, bramble: 4 };
	const waiting = { ...firstPicnic, fair: { today: false, best: 5, entries: 2 },
		stock: { ...firstPicnic.stock, moonberry: 5 },
		guestbook: { ...book, visits, last: "maple", plan: "moonberry", offers: { ...book.offers, moonberry: "bramble" } } };
	await mount(waiting);
	await press("farm-next");
	expect(text()).toContain("Next title · Keeper of the Guestbook");
	expect(text()).not.toContain("red leaf fit perfectly");
	expect(text()).not.toContain("Title earned");
	mockRpc.mockResolvedValueOnce({ ok: true, farm: {
		...waiting, revision: 3, fair: { today: true, best: 5, entries: 3 }, stock: { ...waiting.stock, moonberry: 0 },
		guestbook: { ...book, visits: { ...visits, bramble: 5 }, last: "bramble", plan: "mixed",
			reopens_at: "2027-02-02T00:00:00Z" },
	}, receipt: { guest: "bramble", visits: 5, entries: 3, xp: 5, title: "keeper_of_the_guestbook" } });
	await press("farm-enter");
	expect(text()).toContain("Title earned");
	expect(text()).toContain("red leaf fit perfectly");
	expect(text()).toContain("Guestbook · 45 notes");
	expect(has("farm-rosette-silver")).toBe(true);
	await press("farm-guestbook");
	expect(text()).toContain("Keeper of the Guestbook");
	expect(text()).not.toContain("Next title");
});

test("a guest plan that completes after the player left the sheet cannot reopen it", async () => {
	await mount(firstPicnic);
	await press("farm-book");
	await press("farm-open-fair");
	await press("farm-change-guest");
	let done!: (value: unknown) => void;
	mockRpc.mockReturnValueOnce(new Promise((resolve) => { done = resolve; }));
	await press("farm-plan-dot");
	await closeSheet();
	await act(async () => done({
		ok: true, farm: { ...firstPicnic, revision: 3, guestbook: { ...firstPicnic.guestbook, plan: "mixed" } },
		receipt: { guest: "dot" },
	}));
	expect(find("farm-next").props.accessibilityLabel).toContain("Dot");
	expect(find("farm-sheet").props.visible).toBe(false);
});

test.each([false, true])("only growing plants move on a confirmed tickle, once per revision (reduced motion %s)", async (reduced) => {
	const bed = { ...starter.beds.clover, ready_at: "2027-02-01T15:00:00Z" };
	const growing = { ...firstPicnic, beds: { clover: starter.beds.clover, moonberry: bed } };
	await mount(growing, false, reduced);
	const spring = jest.spyOn(Animated, "spring");
	try {
		act(() => live.onTickle());
		expect(spring).not.toHaveBeenCalled();
		act(() => live.onTickle(3));
		expect(spring).toHaveBeenCalledTimes(reduced ? 0 : 1);
		expect(text()).toContain("Growing faster!");
		act(() => live.onTickle(3));
		expect(spring).toHaveBeenCalledTimes(reduced ? 0 : 1);
		expect(mockRpc).toHaveBeenCalledTimes(1);
	} finally {
		spring.mockRestore();
	}
});

test("with a meal ready for tomorrow, Home suggests an upgrade without spending the guest’s share", async () => {
	const stocked = { ...firstPicnic, guestbook: { ...firstPicnic.guestbook, plan: "clover" },
		stock: { ...firstPicnic.stock, clover: 8 } };
	await mount(stocked);
	await press("farm-next");
	expect(text()).toContain("1 more Lunch for Duckling");
	expect(text()).toContain("Keep 3 Lunches for Hazel.");
	expect(text()).toContain("First note from Hazel");
	expect(has("farm-enter")).toBe(false);
	await press("farm-spare");
	expect(has("farm-plant")).toBe(true);
	expect(mockRpc).toHaveBeenCalledTimes(1);
	await closeSheet();
	act(() => view.unmount());
	await mount({ ...stocked, stock: { ...stocked.stock, clover: 9 } });
	await press("farm-next");
	expect(text()).toContain("enough for Duckling and Hazel");
	await press("farm-spare");
	expect(has("farm-buy-duckling")).toBe(true);
	expect(mockRpc).toHaveBeenCalledTimes(2);
});

test("after the last upgrade and project, an extra crate leads to bunting only when it leaves the meal intact", async () => {
	const grown = { ...firstPicnic, valley: { total: 72, mine: 0, today: 0 },
		improvements: { duckling: true, rabbit: true, glasshouse: true, mill: true },
		stock: { ...firstPicnic.stock, clover: 2, moonberry: 5 } };
	await mount(grown);
	await press("farm-next");
	expect(has("farm-spare")).toBe(false);
	await closeSheet();
	act(() => view.unmount());
	await mount({ ...grown, stock: { ...grown.stock, clover: 3 } });
	await press("farm-next");
	expect(text()).toContain("3 spare Lunches");
	await press("farm-spare");
	expect(has("farm-supply-clover")).toBe(true);
	expect(mockRpc).toHaveBeenCalledTimes(2);
});
