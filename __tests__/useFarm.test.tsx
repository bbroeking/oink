import React from "react";
import { AppState, type AppStateStatus } from "react-native";
import TestRenderer, { act } from "react-test-renderer";
import { useFarm } from "@/hooks/useFarm";
import starter from "@/testdata/season3Farm.json";

const mockRpc = jest.fn();
const mockRefreshBank = jest.fn();
jest.mock("@/utils/rpc", () => ({ rpcAction: (...args: unknown[]) => mockRpc(...args) }));

let home: ReturnType<typeof useFarm>;
function Home({ id, focused = true }: { id: string | null; focused?: boolean }) {
	const farm = useFarm(id, focused, mockRefreshBank);
	React.useLayoutEffect(() => { home = farm; });
	return null;
}
const ok = (revision: number) => ({ ok: true, farm: { ...starter, revision } });
const harvest = { action: "harvest", crop: "clover", beats: ["left", "right", "up"] } as const;
let renderer: TestRenderer.ReactTestRenderer;
let change: (state: AppStateStatus) => void;

async function open(id: string | null = "a") {
	renderer = TestRenderer.create(<Home id={id} />);
	await act(async () => {});
}
function delayOne() {
	let resolve!: (data: unknown) => void;
	mockRpc.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
	return resolve;
}

beforeEach(() => {
	jest.useFakeTimers();
	mockRpc.mockReset().mockResolvedValue(ok(0));
	mockRefreshBank.mockClear();
	jest.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
		change = listener;
		return { remove: jest.fn() } as never;
	});
});

afterEach(() => {
	act(() => renderer.unmount());
	jest.restoreAllMocks();
	jest.useRealTimers();
});

test("signed out and inactive sessions leave the ordinary Barn alone", async () => {
	await open(null);
	expect(mockRpc).not.toHaveBeenCalled();
	mockRpc.mockResolvedValueOnce({ ok: false, reason: "inactive" });
	await act(async () => renderer.update(<Home id="a" />));
	expect(mockRpc).toHaveBeenCalledWith("farm_state");
	expect(home.farm).toBeNull();
	expect(home.offline).toBe(false);
	expect(mockRefreshBank).not.toHaveBeenCalled();
});

test("a verified inactive Barn notices the launch without leaving Home or polling in the background", async () => {
	const original = AppState.currentState;
	try {
		AppState.currentState = "background";
		mockRpc.mockResolvedValueOnce({ ok: false, reason: "inactive" });
		await open();
		await act(async () => { jest.advanceTimersByTime(300_000); });
		expect(mockRpc).toHaveBeenCalledTimes(1);
		AppState.currentState = "active";
		await act(async () => { jest.advanceTimersByTime(299_999); });
		expect(mockRpc).toHaveBeenCalledTimes(1);
		await act(async () => { jest.advanceTimersByTime(1); });
		expect(home.farm?.revision).toBe(0);
		expect(mockRefreshBank).toHaveBeenCalledTimes(1);
		await act(async () => { jest.advanceTimersByTime(60_000); });
		expect(mockRpc).toHaveBeenCalledTimes(3);
		expect(mockRefreshBank).toHaveBeenCalledTimes(1);
	} finally {
		AppState.currentState = original;
	}
});

test("missing or unrecognized RPCs do not start a polling loop", async () => {
	const original = AppState.currentState;
	try {
		AppState.currentState = "active";
		mockRpc.mockResolvedValueOnce({ ok: false, reason: "no_data" });
		await open();
		await act(async () => { jest.advanceTimersByTime(600_000); });
		expect(mockRpc).toHaveBeenCalledTimes(1);
	} finally {
		AppState.currentState = original;
	}
});

test("a rollback while Home stays open refreshes the restored tickle bank exactly once", async () => {
	await open();
	expect(mockRefreshBank).not.toHaveBeenCalled();
	mockRpc.mockResolvedValueOnce({ ok: false, reason: "network" });
	await act(async () => { await home.refresh(); });
	expect(mockRefreshBank).not.toHaveBeenCalled();
	mockRpc.mockResolvedValue({ ok: false, reason: "inactive" });
	await act(async () => { await home.refresh(); });
	expect(home.farm).toBeNull();
	expect(mockRefreshBank).toHaveBeenCalledTimes(1);
	await act(async () => { await home.refresh(); });
	expect(mockRefreshBank).toHaveBeenCalledTimes(1);
});

test("changing pigs hides private data immediately, rejects old callbacks and ignores late replies", async () => {
	await open();
	const prior = home;
	const finish = delayOne();
	const read = home.refresh();
	const next = delayOne();
	act(() => renderer.update(<Home id="b" />));
	expect(home.farm).toBeNull();
	await act(async () => {
		finish(ok(10));
		await read;
		expect(await prior.act(harvest)).toBeNull();
	});
	expect(home.farm).toBeNull();
	await act(async () => next(ok(2)));
	expect(mockRefreshBank).not.toHaveBeenCalled();
	expect(home.farm?.revision).toBe(2);
	expect(mockRpc).toHaveBeenCalledTimes(3);
});

test("a burst sends a single intent at the displayed revision and never rewinds the receipt", async () => {
	await open();
	const early = delayOne();
	const read = home.refresh();
	const finish = delayOne();
	let pending!: ReturnType<typeof home.act>;
	act(() => { pending = home.act(harvest); });
	expect(home.busy).toBe(true);
	expect(mockRpc).toHaveBeenLastCalledWith("farm_action", {
		p_revision: 0, p_action: "harvest", p_args: { crop: "clover", beats: harvest.beats },
	});
	expect(await home.act(harvest)).toBeNull();
	expect(mockRpc).toHaveBeenCalledTimes(3);
	await act(async () => {
		finish({ ...ok(1), receipt: { crop: "clover", amount: 4, xp: 3, bonus: true } });
		expect(await pending).toMatchObject({ ok: true, message: expect.stringMatching(/4 Lunches.*3 XP/) });
		early(ok(0));
		await read;
	});
	expect(home.busy).toBe(false);
	expect(home.farm?.revision).toBe(1);
});

test("rejections reconcile, and losing an acknowledgement only retries the read", async () => {
	await open();
	mockRpc.mockResolvedValueOnce({ ...ok(3), ok: false, reason: "stale" });
	await act(async () => { expect(await home.act(harvest)).toMatchObject({ ok: false }); });
	expect(home.farm?.revision).toBe(3);
	mockRpc.mockResolvedValueOnce({ ok: false, reason: "network" }).mockResolvedValueOnce(ok(4));
	await act(async () => { expect(await home.act(harvest)).toMatchObject({ ok: false }); });
	expect(home.farm?.revision).toBe(4);
	expect(mockRpc.mock.calls.map(([name]) => name)).toEqual(["farm_state", "farm_action", "farm_action", "farm_state"]);
});

test("a transient failure preserves the last view, then foreground, focus and rollback reconcile", async () => {
	await open();
	mockRpc.mockResolvedValueOnce({ ok: false, reason: "network" });
	await act(async () => { await home.refresh(); });
	expect(home.farm).toEqual(starter);
	expect(home.offline).toBe(true);
	mockRpc.mockResolvedValueOnce(ok(5));
	await act(async () => change("active"));
	expect(home.offline).toBe(false);
	expect(home.farm?.revision).toBe(5);
	await act(async () => renderer.update(<Home id="a" focused={false} />));
	mockRpc.mockResolvedValueOnce({ ok: false, reason: "inactive" });
	await act(async () => renderer.update(<Home id="a" />));
	expect(home.farm).toBeNull();
});

test("only a confirmed change to a growing bed schedules a read and taps coalesce", async () => {
	await open();
	act(() => { home.onTickle(); home.onTickle(0); jest.advanceTimersByTime(1000); });
	expect(mockRpc).toHaveBeenCalledTimes(1);
	mockRpc.mockResolvedValueOnce(ok(3));
	act(() => { home.onTickle(1); home.onTickle(2); home.onTickle(3); });
	expect(home.farm?.revision).toBe(0);
	await act(async () => { jest.advanceTimersByTime(450); });
	expect(home.farm?.revision).toBe(3);
	expect(mockRpc).toHaveBeenCalledTimes(2);
});
