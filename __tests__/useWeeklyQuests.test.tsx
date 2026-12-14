// This week's quests: a claim sends claim_bounty with the quest's code and
// re-reads the week when it lands. One claim at a time: a second tap while the
// first is in flight is refused without a second call.

import React, { useLayoutEffect } from "react";
import TestRenderer, { act } from "react-test-renderer";

const mockRpc = jest.fn();
jest.mock("@/utils/rpc", () => ({ rpc: (...args: unknown[]) => mockRpc(...args) }));
jest.mock("expo-router/react-navigation", () => ({
	useFocusEffect: (cb: () => void) => require("react").useEffect(cb, [cb]),
}));
jest.mock("expo-haptics", () => ({
	notificationAsync: jest.fn().mockResolvedValue(undefined),
	NotificationFeedbackType: { Success: "success" },
}));

import {
	useWeeklyQuests,
	type WeeklyBounty,
	type WeeklyQuests,
} from "@/components/season1/almanac/useWeeklyQuests";

const week: WeeklyBounty[] = [
	{
		code: "lucky_hog",
		slot_code: "lucky_hog",
		rerolled: false,
		name: "Lucky Hog",
		description: "dig 3 feedings",
		goal: 3,
		progress: 3,
		reward_snouts: 100,
		claimed: false,
	},
];

let current!: WeeklyQuests;
function Probe() {
	const value = useWeeklyQuests();
	useLayoutEffect(() => {
		current = value;
	});
	return null;
}

async function mount() {
	mockRpc.mockReset();
	mockRpc.mockImplementation(async (name: string) => (name === "my_weekly_bounties" ? week : null));
	let tree!: TestRenderer.ReactTestRenderer;
	await act(async () => {
		tree = TestRenderer.create(<Probe />);
	});
	mockRpc.mockClear();
	return tree;
}

describe("useWeeklyQuests", () => {
	test("a claim sends claim_bounty with the code and re-reads the week", async () => {
		const tree = await mount();
		expect(current.quests).toEqual(week);
		mockRpc.mockImplementation(async (name: string) =>
			name === "claim_bounty" ? { ok: true } : [{ ...week[0], claimed: true }]
		);
		let ok = false;
		await act(async () => {
			ok = await current.claim("lucky_hog");
		});
		expect(ok).toBe(true);
		expect(mockRpc).toHaveBeenCalledWith("claim_bounty", { bounty_code: "lucky_hog" });
		expect(mockRpc).toHaveBeenCalledWith("my_weekly_bounties");
		expect(current.quests?.[0].claimed).toBe(true);
		act(() => tree.unmount());
	});

	test("a refused claim reports false and leaves the week as it was", async () => {
		const tree = await mount();
		mockRpc.mockImplementation(async (name: string) =>
			name === "claim_bounty" ? { ok: false, reason: "not_ready" } : week
		);
		let ok = true;
		await act(async () => {
			ok = await current.claim("lucky_hog");
		});
		expect(ok).toBe(false);
		expect(mockRpc).not.toHaveBeenCalledWith("my_weekly_bounties");
		expect(current.busyCode).toBeNull();
		act(() => tree.unmount());
	});

	test("one claim at a time: a second tap while the first is in flight is refused", async () => {
		const tree = await mount();
		let release!: (value: unknown) => void;
		mockRpc.mockImplementation((name: string) =>
			name === "claim_bounty"
				? new Promise((resolve) => {
						release = resolve;
					})
				: Promise.resolve(week)
		);
		let first!: Promise<boolean>;
		act(() => {
			first = current.claim("lucky_hog");
		});
		expect(current.busyCode).toBe("lucky_hog");
		let second = true;
		await act(async () => {
			second = await current.claim("lucky_hog");
		});
		expect(second).toBe(false);
		expect(mockRpc.mock.calls.filter(([name]) => name === "claim_bounty")).toHaveLength(1);
		await act(async () => {
			release({ ok: true });
			await first;
		});
		expect(current.busyCode).toBeNull();
		act(() => tree.unmount());
	});
});
