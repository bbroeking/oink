import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { SafeAreaProvider } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { PopupQueueProvider, POPUP_HANDOFF_GAP_MS } from "@/components/ui";
import { MotionPolicyProvider } from "@/hooks/useMotionPolicy";
import { Season3TransitionModal } from "@/components/Season3TransitionModal";
import { useSeason3Opening } from "@/hooks/useSeason3Opening";
import { transitionKey, shouldShowHungerIntro } from "@/utils/season2Finale";

const mockPlay = jest.fn();
const mockEvents = new Map<string, (event?: unknown) => void>();
const mockPlayer = {
	status: "loading", play: mockPlay, muted: false, loop: true,
	addListener: (name: string, handler: (event?: unknown) => void) => {
		mockEvents.set(name, handler);
		return { remove: () => mockEvents.delete(name) };
	},
};
jest.mock("expo-video", () => ({
	VideoView: "VideoView",
	useVideoPlayer: (_asset: unknown, setup: (player: typeof mockPlayer) => void) => {
		jest.requireActual<typeof import("react")>("react").useMemo(() => setup(mockPlayer), []);
		return mockPlayer;
	},
}));
const mockRpc = jest.fn();
jest.mock("@/utils/rpc", () => ({ rpc: (name: string) => mockRpc(name) }));
jest.mock("@/utils/supabase", () => ({ supabase: {} }));

let renderer: TestRenderer.ReactTestRenderer;
const metrics = { frame: { x: 0, y: 0, width: 320, height: 568 }, insets: { top: 20, left: 0, right: 0, bottom: 0 } };
let story!: ReturnType<typeof useSeason3Opening>;
function Host({ id, focused }: { id: string; focused: boolean }) {
	const opening = useSeason3Opening(id, focused);
	React.useLayoutEffect(() => { story = opening; });
	return <Season3TransitionModal {...opening} />;
}
function view(id = "a", reduced = false, focused = true) {
	return (
		<SafeAreaProvider initialMetrics={metrics}>
			<MotionPolicyProvider reduceMotion={reduced}>
				<PopupQueueProvider><Host key={id} id={id} focused={focused} /></PopupQueueProvider>
			</MotionPolicyProvider>
		</SafeAreaProvider>
	);
}
async function open(reduced = false, focused = true) {
	renderer = TestRenderer.create(view("a", reduced, focused));
	await act(async () => {});
}
function tap(id: string) {
	act(() => renderer.root.findByProps({ testID: id }).props.onPress());
}
const text = () => JSON.stringify(renderer.toJSON());

beforeEach(async () => {
	jest.useFakeTimers();
	await AsyncStorage.clear();
	mockPlay.mockClear();
	mockRpc.mockReset().mockImplementation(async (name: string) => name === "my_season_reset"
		? { ok: true, season_id: "snout_season_3", kinds: ["tickle_bank"] }
		: { ok: true, granted: true, title_ids: ["feast_companion"] });
});
afterEach(() => {
	if (renderer) act(() => renderer.unmount());
	jest.useRealTimers();
});

test("only a confirmed Season 1 may start the old tale at login", () => {
	expect(shouldShowHungerIntro("snout_season_1")).toBe(true);
	for (const id of [null, undefined, "", "snout_season_2", "snout_season_3", "snout_season_4"]) {
		expect(shouldShowHungerIntro(id)).toBe(false);
	}
});

test("waits for focus, skips to real receipts, marks only on exit, and replays on demand", async () => {
	await open(false, false);
	expect(mockPlay).not.toHaveBeenCalled();
	await act(async () => renderer.update(view()));
	expect(mockPlay).toHaveBeenCalledTimes(1);
	expect(mockPlayer.muted).toBe(true);
	tap("farm-story-skip");
	expect(text()).toContain("Feast Companion");
	expect(text()).toContain("tickle bank");
	expect(await AsyncStorage.getItem(transitionKey("a"))).toBeNull();
	expect(mockEvents.size).toBe(0);
	tap("farm-story-done");
	await act(async () => { jest.advanceTimersByTime(POPUP_HANDOFF_GAP_MS); });
	expect(await AsyncStorage.getItem(transitionKey("a"))).toBe("1");
	expect(story.visible).toBe(false);
	await act(async () => story.replay());
	expect(mockPlay).toHaveBeenCalledTimes(2);
	act(() => mockEvents.get("playToEnd")?.());
	expect(text()).toContain("Feast Companion");
});

test("a watched opening stays closed for one pig only, and reduced motion never starts a player", async () => {
	await AsyncStorage.setItem(transitionKey("a"), "1");
	await open(true);
	expect(story.visible).toBe(false);
	mockRpc.mockResolvedValue(null);
	await act(async () => renderer.update(view("b", true)));
	expect(text()).toContain("one little seed");
	expect(text()).toContain("Pip");
	expect(text()).toContain("no tickles");
	expect(text()).not.toContain("tickle bank");
	expect(text()).not.toContain("Feast Companion");
	expect(mockPlay).not.toHaveBeenCalled();
});

test("leaving before the receipts arrive retries the note on return without a second film", async () => {
	let finish!: (value: unknown) => void;
	mockRpc.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
	await open(true);
	expect(text()).toContain("checking");
	tap("farm-story-done");
	expect(await AsyncStorage.getItem(transitionKey("a"))).toBe("receipt");
	await act(async () => {
		finish({ ok: true, granted: true, title_ids: ["feast_finisher"] });
		jest.advanceTimersByTime(POPUP_HANDOFF_GAP_MS);
	});
	expect(story.visible).toBe(false);
	await act(async () => renderer.update(view("a", false, false)));
	await act(async () => renderer.update(view()));
	expect(text()).toContain("Feast Companion");
	expect(text()).toContain("tickle bank");
	expect(text()).not.toContain("Feast Finisher");
	expect(text()).not.toContain("Pick the ripe Clover");
	expect(mockPlay).not.toHaveBeenCalled();
	tap("farm-story-done");
	expect(await AsyncStorage.getItem(transitionKey("a"))).toBe("1");
});

test("an offline retry stays quiet and verified empty receipts close the reminder", async () => {
	await AsyncStorage.setItem(transitionKey("a"), "receipt");
	mockRpc.mockResolvedValueOnce(null);
	await open();
	expect(story.visible).toBe(false);
	expect(await AsyncStorage.getItem(transitionKey("a"))).toBe("receipt");
	mockRpc.mockResolvedValueOnce({ ok: true, granted: false, title_ids: [] })
		.mockResolvedValueOnce({ ok: true, season_id: "snout_season_3", kinds: [] });
	await act(async () => renderer.update(view("a", false, false)));
	await act(async () => renderer.update(view()));
	expect(await AsyncStorage.getItem(transitionKey("a"))).toBe("1");
	expect(story.visible).toBe(false);
	expect(mockPlay).not.toHaveBeenCalled();
	expect(mockRpc).toHaveBeenCalledTimes(4);
});

test.each(["error", "stalled", "read"])("an %s film has a complete, dismissible story", async (caseName) => {
	await open();
	if (caseName === "error") act(() => mockEvents.get("statusChange")?.({ status: "error" }));
	if (caseName === "stalled") act(() => { jest.advanceTimersByTime(40_000); });
	if (caseName === "read") tap("farm-story-read");
	expect(text()).toContain("one little seed");
	expect(text()).toContain("giggle");
	expect(text()).toContain("Feast Companion");
	tap("farm-story-done");
	expect(story.visible).toBe(false);
});
