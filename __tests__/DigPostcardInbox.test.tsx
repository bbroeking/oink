// The dig-postcard inbox stamps each card with the way it travelled: a top-left
// ribbon reading FROM on a postcard a friend sent you and TO on one you sent,
// beside the other pig's name. The stamp clips itself (`clipRadius`), so the
// card keeps its hard sticker shadow.

import React from "react";
import TestRenderer, { act } from "react-test-renderer";

// The ui barrel reaches utils/log → Sentry, whose native init arms a timer
// that keeps Jest from exiting; the same no-op mock the Barn tests use.
jest.mock("@sentry/react-native", () => ({
  captureException: jest.fn(),
  captureMessage: jest.fn(),
  addBreadcrumb: jest.fn(),
}));
// A mounted inbox is a focused one: the focus effect runs as a plain effect.
jest.mock("expo-router/react-navigation", () => ({
  useFocusEffect: (cb: () => void) => require("react").useEffect(cb, [cb]),
}));

const mockFetch = jest.fn();
jest.mock("@/utils/digPostcards", () => ({
  ...jest.requireActual("@/utils/digPostcards"),
  fetchDigPostcards: () => mockFetch(),
  markDigPostcardsOpened: jest.fn().mockResolvedValue(undefined),
  cheerDigPostcard: jest.fn(),
}));

import { DigPostcardInbox } from "@/components/DigPostcardInbox";
import type { DigPostcard } from "@/utils/digPostcards";

const postcard = (over: Partial<DigPostcard>): DigPostcard => ({
  id: "p",
  senderId: "friend",
  recipientId: "me",
  senderUsername: "Bramble",
  recipientUsername: "Me",
  feedingNumber: 12,
  cells: [],
  digs: 4,
  finds: 1,
  goldenInDigs: null,
  createdAt: "2026-12-12T18:00:00Z",
  recipientOpenedAt: "2026-12-12T19:00:00Z",
  cheeredAt: null,
  ...over,
});

async function mount(cards: DigPostcard[]) {
  mockFetch.mockResolvedValue(cards);
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(<DigPostcardInbox userId="me" />);
  });
  return renderer;
}

// The ribbon's band is the node that carries both the test id and the label.
const stamp = (renderer: TestRenderer.ReactTestRenderer, id: string) =>
  renderer.root
    .findAll(
      (n) =>
        n.props.testID === `postcard-ribbon-${id}` &&
        typeof n.props.accessibilityLabel === "string"
    )
    .map((n) => n.props.accessibilityLabel)[0];

describe("DigPostcardInbox", () => {
  it("stamps a received postcard FROM and a sent one TO", async () => {
    const renderer = await mount([
      postcard({ id: "in" }),
      postcard({
        id: "out",
        senderId: "me",
        recipientId: "friend",
        senderUsername: "Me",
        recipientUsername: "Bramble",
      }),
    ]);
    expect(stamp(renderer, "in")).toBe("From");
    expect(stamp(renderer, "out")).toBe("To");
    act(() => renderer.unmount());
  });

  it("draws the stamp inside its own clip so the card keeps its shadow", async () => {
    const renderer = await mount([postcard({ id: "in" })]);
    const clips = renderer.root.findAll(
      (n) => n.props.testID === "postcard-ribbon-in-clip"
    );
    expect(clips.length).toBeGreaterThan(0);
    act(() => renderer.unmount());
  });
});
