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

const mockRpc = jest.fn();
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
jest.mock("expo-video", () => ({ VideoView: "VideoView", useVideoPlayer: jest.fn() }));
jest.mock("@/utils/rpc", () => ({ rpcAction: (...args: unknown[]) => mockRpc(...args), rpc: async () => null }));
jest.mock("@/utils/supabase", () => ({ supabase: {} }));

const metrics = { frame: { x: 0, y: 0, width: 375, height: 667 }, insets: { top: 20, left: 0, right: 0, bottom: 0 } };
let view: TestRenderer.ReactTestRenderer;
function Home({ equipped = false }: { equipped?: boolean }) {
	const controller = useFarm("sprout", true);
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
