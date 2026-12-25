// Push-notification permission + token registration.
//
// We DO NOT ask for permission on app launch — Apple's grant rate is
// dramatically higher when the prompt is tied to a feature the user
// already cares about. Call `ensurePushPermission()` the first time
// a user touches a social surface (Friends tab, Tickle Trade pill,
// etc.) and it handles the full flow: check existing status, ask if
// undetermined, register, persist token.
//
// Subsequent calls are cheap: if the token is already registered, we
// return immediately. If the user previously denied, we just no-op
// (calling getPermissionsAsync wouldn't reprompt; user has to go to
// iOS Settings to flip it).
import * as Notifications from "expo-notifications";
import Constants from "expo-constants";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { rpcAction } from "./rpc";
import { foregroundNotificationBehavior } from "./notificationPolicy";

const PUSH_TOKEN_CACHE_KEY = "ttp_push_token_v1";

// Pushes are re-engagement by default: background/terminated delivery still
// behaves normally, but a push received while the player is already in-game is
// quiet unless its producer explicitly sends `{ foreground: "alert" }`.
// This prevents self-caused rewards from sounding over their own receipt UI.
Notifications.setNotificationHandler({
	handleNotification: async (notification) =>
		foregroundNotificationBehavior(notification.request.content.data),
});

export type EnsurePushPermissionOptions = {
	userId?: string | null;
	force?: boolean;
};

let inFlight: Promise<string | null> | null = null;
let inFlightForced = false;
let syncedPushState: { userId: string; token: string | null } | null = null;
let syncGeneration = 0;

/** Test seam: clears the in-memory token-sync memo between unit tests. */
export function resetPushTokenMemoForTests(): void {
	syncedPushState = null;
	syncGeneration += 1;
	inFlight = null;
	inFlightForced = false;
}

async function resolvePushUserId(
	explicitUserId?: string | null
): Promise<string | null> {
	if (explicitUserId) return explicitUserId;
	try {
		const { supabase } =
			require("./supabase") as typeof import("./supabase");
		const { data } = await supabase.auth.getSession();
		return data.session?.user?.id ?? null;
	} catch {
		return null;
	}
}

export function ensurePushPermission(
	options?: EnsurePushPermissionOptions
): Promise<string | null> {
	// Coalesce concurrent calls so we don't double-prompt. If a forced
	// revalidation arrives while an unforced call is in flight, run it once
	// the in-flight call settles.
	if (inFlight) {
		if (options?.force && !inFlightForced) {
			return inFlight.then(() => ensurePushPermission(options));
		}
		return inFlight;
	}
	inFlightForced = Boolean(options?.force);
	inFlight = doEnsure(options).finally(() => {
		inFlight = null;
		inFlightForced = false;
	});
	return inFlight;
}

async function doEnsure(
	options?: EnsurePushPermissionOptions
): Promise<string | null> {
	if (Platform.OS === "web") return null;

	const generation = syncGeneration;
	const force = Boolean(options?.force);

	// Read the device cache, but do not trust it before checking current OS
	// permission. A player can revoke notifications in Settings after the token
	// was cached; treating that cache as an unconditional success creates a false
	// enabled state in every feature that depends on pushes.
	let cached: string | null = null;
	try {
		cached = await AsyncStorage.getItem(PUSH_TOKEN_CACHE_KEY);
	} catch {
		// Unreadable cache: skip the fast path and fetch a fresh token below.
	}

	const { status: existing } = await Notifications.getPermissionsAsync();
	let status = existing;
	if (status !== "granted") {
		// Only prompt when status is undetermined. If denied, requesting
		// again is a no-op on iOS — user has to go to Settings.
		if (status !== "denied") {
			const res = await Notifications.requestPermissionsAsync();
			status = res.status;
		}
	}

	const userId = await resolvePushUserId(options?.userId);

	if (status !== "granted") {
		try {
			await AsyncStorage.removeItem(PUSH_TOKEN_CACHE_KEY);
		} catch {
			// A leftover entry is harmless: the cache is never trusted before the permission check.
		}
		if (
			!force &&
			userId &&
			syncedPushState &&
			syncedPushState.userId === userId &&
			syncedPushState.token === null
		) {
			return null;
		}
		// Persist the denial intent on the server so we can surface
		// "enable notifications" hints in places that need it.
		const cleared = await rpcAction("set_push_token", { token: null });
		if (syncGeneration === generation) {
			if (cleared.ok && userId) {
				syncedPushState = { userId, token: null };
			} else if (syncedPushState?.userId === userId) {
				syncedPushState = null;
			}
		}
		return null;
	}

	// Fast path after permission validation. Re-register once per (userId, token)
	// in this process unless forced, so tab refocuses don't repeat identical
	// set_push_token writes while account switches and OS revocations still sync.
	if (cached) {
		if (
			!force &&
			userId &&
			syncedPushState &&
			syncedPushState.userId === userId &&
			syncedPushState.token === cached
		) {
			return cached;
		}
		const registered = await rpcAction("set_push_token", { token: cached });
		if (registered.ok) {
			if (userId && syncGeneration === generation) {
				syncedPushState = { userId, token: cached };
			}
			return cached;
		}
		return null;
	}

	// Project ID from expo config — needed for cross-project tokens.
	const projectId =
		Constants?.expoConfig?.extra?.eas?.projectId ??
		Constants?.easConfig?.projectId;

	let tokenString: string | null = null;
	try {
		const tokenObj = await Notifications.getExpoPushTokenAsync(
			projectId ? { projectId } : undefined
		);
		tokenString = tokenObj.data;
	} catch (e) {
		// Most common cause on sim w/o APNs config: "Failed to get push
		// token for device: ..." — log + no-op so the rest of the
		// social flow keeps working.
		console.warn("Failed to fetch push token:", e);
		return null;
	}

	if (!tokenString) return null;

	const registered = await rpcAction("set_push_token", { token: tokenString });
	if (!registered.ok) return null;
	if (userId && syncGeneration === generation) {
		syncedPushState = { userId, token: tokenString };
	}
	try {
		await AsyncStorage.setItem(PUSH_TOKEN_CACHE_KEY, tokenString);
	} catch (e) {
		console.warn("Failed to cache push token:", e);
		// Don't reject — token still works locally; we'll retry next time.
	}

	return tokenString;
}

/**
 * Clears the account's push token and this device's cached copy. Call on
 * sign-out, while still authenticated.
 *
 * The account holds ONE token (`profiles.expo_push_token`): whichever device
 * registered last. A sign-out that means "this device" passes `accountToken`,
 * the token the account holds right now, and the account's token is cleared
 * only while it is still the one THIS device registered; a token another
 * device registered since is left alone, so that phone keeps its
 * notifications (signing out the SE used to silence the 17 Pro, while the
 * dialog promised "this device"; 2026-10-04). Without it (an account being
 * deleted, or a read that failed) the token is cleared outright, as before:
 * leaving this device subscribed to an account it left is the worse failure.
 */
export async function clearPushToken(accountToken?: string | null) {
	syncedPushState = null;
	syncGeneration += 1;
	let mine: string | null = null;
	try {
		mine = await AsyncStorage.getItem(PUSH_TOKEN_CACHE_KEY);
	} catch {
		// Unreadable: treated as holding no token in the notMine check below.
	}
	// Known, and not this device's (another phone's, or none at all): leave it.
	const notMine = accountToken !== undefined && accountToken !== mine;
	if (!notMine) {
		await rpcAction("set_push_token", { token: null });
	}
	try {
		await AsyncStorage.removeItem(PUSH_TOKEN_CACHE_KEY);
	} catch {
		// A leftover entry is harmless: the cache is never trusted before the permission check.
	}
}

// ── Persistent "Oink me for every Feeding" preference ──────────────────────
// Server truth lives on the account. The client asks for OS permission and
// registers a token before enabling, then writes only the durable preference.
// Remounts/foregrounds read the RPC again; there is no local enabled cache that
// can drift across devices.

export type FeedingPushPreference = {
	enabled: boolean;
};

export type SetFeedingPushPreferenceResult =
	| "enabled"
	| "disabled"
	| "denied"
	| "unavailable"
	| "error";

/** Read account-level Feeding push truth. Null means offline/migration dark. */
export async function getFeedingPushPreference(): Promise<boolean | null> {
	const result = await rpcAction<FeedingPushPreference>(
		"feeding_push_preference"
	);
	return result.ok ? result.enabled : null;
}

/**
 * Enable/disable the account preference. Enabling is deliberately ordered:
 * permission → server token → preference, so denied permission never leaves a
 * true server flag behind. Disabling never asks for permission and always
 * remains available from the same control.
 */
export async function setFeedingPushPreference(
	enabled: boolean
): Promise<SetFeedingPushPreferenceResult> {
	if (!enabled) {
		const result = await rpcAction<FeedingPushPreference>(
			"set_feeding_push_preference",
			{ p_enabled: false }
		);
		await cancelOpenReminder(); // clean up reminders made by older builds
		return result.ok ? "disabled" : "error";
	}

	if (Platform.OS === "web") return "unavailable";

	const token = await ensurePushPermission({ force: true });
	if (!token) {
		try {
			const { status } = await Notifications.getPermissionsAsync();
			return status === "denied" ? "denied" : "unavailable";
		} catch {
			return "unavailable";
		}
	}

	const result = await rpcAction<FeedingPushPreference>(
		"set_feeding_push_preference",
		{ p_enabled: true }
	);
	if (!result.ok) {
		return result.reason === "notifications_unavailable" ? "denied" : "error";
	}

	await cancelOpenReminder(); // server delivery replaces the legacy local job
	return "enabled";
}

// ── Older-build local reminder cleanup ──────────────────────────────────────
// Older builds let a player opt into ONE local "the patch is open" push under
// this fixed identifier. Delivery is server-owned now (the durable feeding
// preference above), so all that remains is cancelling a job an older
// installed build may have left behind.
const OPEN_REMINDER_ID = "patch-open-reminder";

/** Cancel a pending "patch is open" reminder (e.g. the player just dug). */
export async function cancelOpenReminder(): Promise<void> {
	try {
		await Notifications.cancelScheduledNotificationAsync(OPEN_REMINDER_ID);
	} catch {
		// Native notifications module missing (web / a build without the module)
		// or nothing pending — either way there is no reminder left to cancel.
	}
}
