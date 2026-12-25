import React from "react";
import TestRenderer, { act } from "react-test-renderer";
import { StyleSheet, Text } from "react-native";

import { TicketButton } from "../components/ui/TicketButton";

describe("TicketButton", () => {
  test("keeps its outline semantics when disabled instead of fading", () => {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        <TicketButton label="Redeem ticket" stub="Golden" disabled />,
      );
    });

    const pressable = renderer.root.findByProps({
      accessibilityLabel: "Redeem ticket",
    });
    expect(pressable.props.accessibilityState).toEqual({
      disabled: true,
      busy: false,
    });
    expect(StyleSheet.flatten(pressable.props.style).opacity).toBeUndefined();
    act(() => renderer.unmount());
  });

  test("announces and renders a stable loading label", () => {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        <TicketButton
          label="Redeem ticket"
          stub="Golden"
          loading
          loadingLabel="Checking…"
        />,
      );
    });

    const pressable = renderer.root.findByProps({
      accessibilityLabel: "Redeem ticket",
    });
    const labels = renderer.root
      .findAllByType(Text)
      .map((node) => node.props.children);
    expect(pressable.props.accessibilityState).toEqual({
      disabled: true,
      busy: true,
    });
    expect(labels).toContain("Checking…");
    act(() => renderer.unmount());
  });
});
