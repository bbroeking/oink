import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { Text } from "react-native";
import {
  habitatPigBridgeSnapshot,
  publishHabitatPigPresentation,
  registerHabitatPigConsumer,
  registerHabitatPigController,
  resetHabitatPigBridgeForTests,
} from "@/hooks/useHabitatPigBridge";

const mockConsumerState = jest.fn();
const mockBarn = jest.fn();
jest.mock("@/hooks/useHabitatPigBridge", () => {
  const actual = jest.requireActual("@/hooks/useHabitatPigBridge");
  return { ...actual, useHabitatPigConsumer: () => mockConsumerState() };
});
jest.mock("@/hooks/ActiveEffectsProvider", () => ({
  ActiveEffectsProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock("@/components/Barn", () => {
  const { Text: NativeText } = jest.requireActual("react-native");
  return function MockBarn(props: { interiorPigOnly?: boolean; bridgeFallback?: boolean }) {
    mockBarn(props);
    return <NativeText testID="fallback">fallback</NativeText>;
  };
});

// eslint-disable-next-line import/first -- import after the component mocks.
import { HabitatOwnerPig } from "@/components/habitat/HabitatOwnerPig";

describe("habitat pig presentation bridge", () => {
  beforeEach(() => resetHabitatPigBridgeForTests());

  it("moves one mounted Home presentation to an Interior consumer", () => {
    const releaseController = registerHabitatPigController("pig-a");
    publishHabitatPigPresentation("pig-a", <Text testID="shared">Rosie</Text>);
    const releaseConsumer = registerHabitatPigConsumer("pig-a");
    expect(habitatPigBridgeSnapshot("pig-a")).toMatchObject({
      controllers: 1,
      consumers: 1,
    });
    expect(habitatPigBridgeSnapshot("pig-a").presentation).not.toBeNull();
    releaseConsumer();
    releaseController();
  });

  it("uses a sole compact controller for a cold Interior entry", () => {
    mockConsumerState.mockReturnValue({
      loaded: true,
      accountId: "pig-a",
      registered: true,
      controllers: 0,
      consumers: 1,
      presentation: null,
    });
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(<HabitatOwnerPig />); });
    expect(renderer.root.findByProps({ testID: "fallback" })).toBeTruthy();
    expect(mockBarn).toHaveBeenCalledWith(
      expect.objectContaining({ interiorPigOnly: true, bridgeFallback: true }),
    );
  });

  it("renders no fallback controller after sign-out", () => {
    mockConsumerState.mockReturnValue({
      loaded: true,
      accountId: null,
      controllers: 0,
      consumers: 0,
      presentation: null,
    });
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => { renderer = TestRenderer.create(<HabitatOwnerPig />); });
    expect(renderer.toJSON()).toBeNull();
  });

  it("clears the old account presentation and never serves it to another", () => {
    const release = registerHabitatPigController("pig-a");
    publishHabitatPigPresentation("pig-a", <Text>old pig</Text>);
    release();
    registerHabitatPigConsumer("pig-b");
    expect(habitatPigBridgeSnapshot("pig-a").presentation).toBeNull();
    expect(habitatPigBridgeSnapshot("pig-b").presentation).toBeNull();
    expect(habitatPigBridgeSnapshot("pig-b").controllers).toBe(0);
  });
});
