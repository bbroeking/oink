import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { Text } from "react-native";
import {
	MotionPolicyProvider,
	startDecorativeLoop,
	useMotionPolicy,
	type MotionPolicy,
} from "../hooks/useMotionPolicy";

function PolicyProbe() {
	const policy = useMotionPolicy();
	return (
		<Text>
			{policy.reduceMotion ? "reduced" : "full"}:
			{policy.duration(400)}
		</Text>
	);
}

function renderText(node: React.ReactElement) {
	let renderer!: TestRenderer.ReactTestRenderer;
	act(() => {
		renderer = TestRenderer.create(node);
	});
	const children = renderer.root.findByType(Text).props.children;
	const value = Array.isArray(children) ? children.join("") : String(children);
	act(() => renderer.unmount());
	return value;
}

describe("systemic motion policy", () => {
	test("supports deterministic full and reduced overrides for the UI audit lab", () => {
		expect(
			renderText(
				<MotionPolicyProvider reduceMotion={false}>
					<PolicyProbe />
				</MotionPolicyProvider>
			)
		).toContain("full:400");
		expect(
			renderText(
				<MotionPolicyProvider reduceMotion>
					<PolicyProbe />
				</MotionPolicyProvider>
			)
		).toContain("reduced:150");
	});

	test("decorative loops do not start under Reduce Motion and reset to rest", () => {
		const start = jest.fn();
		const stop = jest.fn();
		const rest = jest.fn();
		const reducedPolicy: MotionPolicy = {
			reduceMotion: true,
			allowDecorativeMotion: false,
			largeTransition: "crossfade",
			duration: (_standard, reduced = 150) => reduced,
		};

		const cleanup = startDecorativeLoop({
			policy: reducedPolicy,
			animation: { start, stop } as never,
			rest,
		});
		cleanup();

		expect(start).not.toHaveBeenCalled();
		expect(stop).not.toHaveBeenCalled();
		expect(rest).toHaveBeenCalledTimes(1);
	});

	test("decorative loops start and stop under full motion", () => {
		const start = jest.fn();
		const stop = jest.fn();
		const fullPolicy: MotionPolicy = {
			reduceMotion: false,
			allowDecorativeMotion: true,
			largeTransition: "motion",
			duration: (standard) => standard,
		};

		const cleanup = startDecorativeLoop({
			policy: fullPolicy,
			animation: { start, stop } as never,
		});
		expect(start).toHaveBeenCalledTimes(1);
		cleanup();
		expect(stop).toHaveBeenCalledTimes(1);
	});
});
