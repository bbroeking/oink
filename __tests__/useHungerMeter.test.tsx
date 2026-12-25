import React from "react";
import TestRenderer, { act } from "react-test-renderer";

const mockRpc = jest.fn();
jest.mock("@/utils/rpc", () => ({
	rpc: (...args: unknown[]) => mockRpc(...args),
}));

jest.mock("expo-router/react-navigation", () => ({
	useFocusEffect: (cb: () => void | (() => void)) => {
		const { useEffect } = require("react") as typeof import("react");
		useEffect(() => cb(), [cb]);
	},
}));

import { useHungerMeter } from "@/hooks/useHungerMeter";

describe("useHungerMeter", () => {
	beforeEach(() => {
		mockRpc.mockReset().mockResolvedValue({
			total: 1200,
			stage_index: 1,
			next_threshold: 1800,
		});
	});

	it("fires once on mount (not twice) and refetches when refreshKey bumps", async () => {
		const Probe = ({ refreshKey }: { refreshKey: number }) => {
			useHungerMeter(refreshKey);
			return null;
		};
		let tree!: TestRenderer.ReactTestRenderer;
		await act(async () => {
			tree = TestRenderer.create(<Probe refreshKey={0} />);
		});
		expect(mockRpc).toHaveBeenCalledTimes(1);
		expect(mockRpc).toHaveBeenCalledWith("hunger_meter");

		await act(async () => {
			tree.update(<Probe refreshKey={1} />);
		});
		expect(mockRpc).toHaveBeenCalledTimes(2);
		act(() => tree.unmount());
	});

	it("skips RPC completely while disabled and fetches once enabled", async () => {
		const Probe = ({ enabled }: { enabled: boolean }) => {
			useHungerMeter(0, enabled);
			return null;
		};
		let tree!: TestRenderer.ReactTestRenderer;
		await act(async () => {
			tree = TestRenderer.create(<Probe enabled={false} />);
		});
		expect(mockRpc).not.toHaveBeenCalled();

		await act(async () => {
			tree.update(<Probe enabled />);
		});
		expect(mockRpc).toHaveBeenCalledTimes(1);
		act(() => tree.unmount());
	});
});
