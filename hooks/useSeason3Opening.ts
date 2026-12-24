import { useCallback, useEffect, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { usePopupSlot } from "@/components/ui";
import { POPUP_PRIORITIES } from "@/constants/popupPriorities";
import { markCeremonyShown } from "@/utils/ceremonyGate";
import { rpc } from "@/utils/rpc";
import { confirmedFinale, season2Finale, transitionKey } from "@/utils/season2Finale";

const WELCOME = season2Finale(null, null);
type Opening = { key: string; mode: "story" | "receipt" | "replay" };

// Mounted only after a verified farm read. Storage holds a viewing marker,
// never a title grant, a balance or a farm snapshot.
export function useSeason3Opening(userId: string, focused: boolean) {
	const key = transitionKey(userId);
	const [opening, request] = useState<Opening | null>(null);
	const dismissed = useRef<string | null>(null);
	const [receipt, setReceipt] = useState<{ opening: Opening; info: typeof WELCOME } | null>(null);
	const current = opening?.key === key ? opening : null;
	const info = receipt?.opening === current ? receipt.info : null;
	const receiptOnly = current?.mode === "receipt";
	const wanted = focused && !!current && (!receiptOnly || !!info);
	const slot = usePopupSlot("season3Opening", wanted, POPUP_PRIORITIES.season3Opening);

	useEffect(() => {
		if (!focused) {
			dismissed.current = null;
			return;
		}
		if (current || dismissed.current === key) return;
		let reading = true;
		void AsyncStorage.getItem(key).catch(() => null).then((seen) => {
			if (!reading || seen === "1") return;
			request((prior) => prior?.key === key ? prior : { key, mode: seen === "receipt" ? "receipt" : "story" });
		});
		return () => { reading = false; };
	}, [current, focused, key]);

	useEffect(() => {
		if (!current || !focused) return;
		let reading = true;
		void Promise.all([rpc("my_season_2_finale"), rpc("my_season_reset")]).then(([finale, archive]) => {
			if (!reading) return;
			const verified = confirmedFinale(finale, archive);
			if (!verified) return;
			// A returning player with no titles or reset needs no second interruption.
			if (current.mode === "receipt" && !verified.reset && !verified.titles.length) {
				dismissed.current = key;
				request(null);
				void AsyncStorage.setItem(key, "1").catch(() => {});
				return;
			}
			setReceipt({ opening: current, info: verified });
		});
		return () => { reading = false; };
	}, [current, focused, key]);

	useEffect(() => {
		if (slot.visible) markCeremonyShown();
	}, [slot.visible]);
	const replay = useCallback(() => request({ key, mode: "replay" }), [key]);
	const onDone = () => {
		slot.release();
		dismissed.current = key;
		request(null);
		if (current?.mode === "replay" && !info) return;
		void AsyncStorage.setItem(key, info ? "1" : "receipt").catch(() => {});
	};
	return { visible: slot.visible, onDone, replay, finale: info ?? WELCOME, receiptOnly, pending: !info };
}
