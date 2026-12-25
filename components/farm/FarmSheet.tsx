import React, { useCallback, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { AdaptiveModalScaffold, BodySm, Button, CardTitle, HandLg, Sticker } from "@/components/ui";
import { RADII, SPACE, TILT, WHIMSY } from "@/constants/theme";
import { useMotionPolicy } from "@/hooks/useMotionPolicy";
import type { FarmController } from "@/hooks/useFarm";
import type { Farm, FarmIntent } from "@/utils/farm/model";
import { guestName, remainingPicnics } from "@/utils/farm/picnic";
import type { FarmFeedback } from "@/utils/farm/receipt";
import { basketAt, nextProject, ribbonFor } from "@/utils/farm/rules";
import { FarmLink, FarmStock, farmStyles as shared, isGuestPage, PAGES, type Page } from "./FarmControls";
import { ProjectsPanel, FairPanel, HeirloomsPanel } from "./ValleyPanels";
import { NeighborsPanel } from "./NeighborsPanel";
import { CropPanel } from "./CropPanel";
import { BasketPanel, YardPanel } from "./FarmyardPanels";
import { CropGoal, GuestList, PicnicPanel, PicnicSign } from "./Picnic";
import { Guestbook, GuestPage } from "./Guestbook";

interface Props {
	farm: Farm;
	now: number;
	controller: FarmController;
	visible: boolean;
	page: Page | null;
	go: (page: Page) => void;
	close: () => void;
	replay: () => void;
	pass: () => void;
}

export function FarmSheet({ controller, farm, now, visible, page, go, close, replay, pass }: Props) {
	const { reduceMotion } = useMotionPolicy();
	const [feedback, setFeedback] = useState<FarmFeedback | null>(null);
	const latest = useRef(0);
	const clearFeedback = useCallback(() => {
		latest.current += 1;
		setFeedback(null);
	}, []);
	const [dragging, setDragging] = useState(false);
	const { act, busy, offline, refresh } = controller;
	const submit = useCallback(async (intent: FarmIntent) => {
		clearFeedback();
		const request = latest.current;
		const result = await act(intent);
		if (request !== latest.current) return false;
		setFeedback(result);
		return !!result?.ok;
	}, [act, clearFeedback]);

	const change = (next: Page) => {
		clearFeedback();
		go(next);
	};
	const dismiss = () => {
		clearFeedback();
		close();
	};
	const props = { farm, busy, submit };
	const project = nextProject(farm.valley.total);
	const remaining = remainingPicnics(farm);
	// Start at the receipt after gathering, planting or serving, even when
	// large text pushed the action to the bottom of a long sheet.
	const contentKey = page === "clover" || page === "moonberry"
		? `${page}-${farm.beds[page]?.planted_at ?? "empty"}`
		: page === "fair" && farm.fair.today ? "served" : page ?? "closed";
	const back = page && isGuestPage(page) ? "guestbook" : page === "guests" || page === "guestbook" ? "fair" : "book";
	return (
		<AdaptiveModalScaffold
			sheet
			visible={visible}
			showCloseButton
			dismissOnBackdrop
			contentKey={contentKey}
			animationType={reduceMotion ? "none" : "slide"}
			closeLabel="Close farm book"
			onRequestClose={dismiss}
			scrollViewProps={{ scrollEnabled: !dragging, contentInsetAdjustmentBehavior: "never" }}
			contentContainerStyle={styles.body}
			testID="farm-sheet"
			closeRowContent={page && (
				<View style={styles.rail}>
					{page !== "book" && (
						<Button testID="farm-back" size="xs" variant="lilac" onPress={() => change(back)}>
							{back === "fair" ? "Fair" : PAGES[back]}
						</Button>
					)}
					<CardTitle accessibilityRole="header" style={styles.heading}>
						{isGuestPage(page) ? guestName(page) : PAGES[page]}
					</CardTitle>
				</View>
			)}
		>
			{visible && page && (
				<View style={shared.block}>
					{offline && <Button variant="lilac" full onPress={() => void refresh()}>Offline · check again</Button>}
					{feedback && (
						<Sticker
							shadow="sm" rotate={TILT.card} color={feedback.ok ? "sage" : "peach"}
							radius={RADII.md} style={styles.message}
						>
							<HandLg accessibilityLiveRegion="polite" align="center">{feedback.message}</HandLg>
						</Sticker>
					)}
					{page !== "friends" && page !== "heirlooms" && page !== "guestbook" && !isGuestPage(page)
						&& <FarmStock stock={farm.stock} />}
					{farm.guestbook && (page === "clover" || page === "moonberry") &&
						<CropGoal farm={farm} book={farm.guestbook} now={now} go={change} crop={page} />}
					{(page === "clover" || page === "moonberry") &&
						<CropPanel key={page} {...props} crop={page} now={now} onDrag={setDragging} openBed={change} close={dismiss} />}
					{page === "basket" && <BasketPanel {...props} now={now} />}
					{page === "yard" && <YardPanel {...props} />}
					{page === "projects" && <ProjectsPanel {...props} go={change} />}
					{page === "fair" && (farm.guestbook
						? <PicnicPanel {...props} book={farm.guestbook} now={now} go={change} />
						: <FairPanel {...props} />)}
					{page === "guests" && farm.guestbook &&
						<GuestList {...props} book={farm.guestbook} now={now} go={change} />}
					{page === "guestbook" && farm.guestbook && <Guestbook book={farm.guestbook} go={change} remaining={remaining} />}
					{isGuestPage(page) && farm.guestbook && <GuestPage guest={page} book={farm.guestbook} go={change} remaining={remaining} />}
					{page === "friends" && <NeighborsPanel {...props} onVisit={clearFeedback} />}
					{page === "heirlooms" && <HeirloomsPanel {...props} />}
					{page === "book" && (
						<View style={shared.stack}>
							{farm.guestbook && <PicnicSign farm={farm} book={farm.guestbook} now={now} go={change} inBook />}
							<FarmLink
								picture="duckling" title={PAGES.yard} note="Spend your harvest on help around the farm."
								onPress={() => change("yard")} testID="farm-open-yard"
							/>
							<FarmLink
								picture="basket" title={PAGES.basket} note={`${basketAt(farm, now)} Compost waiting`}
								onPress={() => change("basket")} testID="farm-open-basket"
							/>
							<FarmLink
								picture="bridge" title={PAGES.projects}
								note={project ? `${project.name} · ${farm.valley.total} of ${project.goal} crates` : "Every project is finished!"}
								onPress={() => change("projects")} testID="farm-open-projects"
							/>
							{!farm.guestbook && <FarmLink
								picture="ribbon" ribbon={ribbonFor(farm.fair.entries)} title={PAGES.fair}
								note={farm.fair.today ? "Entered today" : "Bring 2 Lunches and 1 Moonberry."}
								onPress={() => change("fair")} testID="farm-open-fair"
							/>}
							<FarmLink
								picture="rabbit" title={PAGES.friends} note={farm.sharing ? "Your gate is open to friends." : "Your farm is private."}
								onPress={() => change("friends")} testID="farm-open-friends"
							/>
							<FarmLink
								picture="jam" title={PAGES.heirlooms} note="Choose a keepsake to display."
								onPress={() => change("heirlooms")} testID="farm-open-heirlooms"
							/>
							<BodySm align="center" tone="secondary">
								Tickle your pig to grow crops. Tap a bed to plant or pick. Crops never spoil.
							</BodySm>
							<Button variant="lilac" full onPress={pass} testID="farm-pass">Season 3 pass</Button>
							<Button variant="link" onPress={replay} testID="farm-replay">Replay Rosie’s story</Button>
						</View>
					)}
				</View>
			)}
		</AdaptiveModalScaffold>
	);
}

const styles = StyleSheet.create({
	body: { width: "100%", maxWidth: 580, alignSelf: "center", paddingHorizontal: SPACE.lg, paddingBottom: SPACE.xl, paddingTop: SPACE.xs },
	// Let the header grow when Dynamic Type puts the title below the back button.
	rail: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE.sm },
	heading: { flexShrink: 1, color: WHIMSY.ink },
	message: { padding: SPACE.sm },
});
