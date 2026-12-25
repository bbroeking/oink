// RevenueCat webhook → server-side entitlement validation.
//
// Configure in RevenueCat dashboard → your project → Integrations → Webhooks:
//   URL: https://<your-project>.supabase.co/functions/v1/revenuecat-webhook
//   Authorization header: Bearer <RC_WEBHOOK_AUTH_HEADER value below>
//
// Deploy:
//   supabase functions deploy revenuecat-webhook --no-verify-jwt
//
// Required env vars (set via supabase CLI):
//   supabase secrets set RC_WEBHOOK_AUTH_HEADER=<random_secret>
//   SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are auto-injected.

// deno-lint-ignore-file
// @ts-nocheck — runs in Deno on Supabase Edge, not in our RN tsconfig.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const RC_AUTH_TOKEN = Deno.env.get("RC_WEBHOOK_AUTH_HEADER");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const supabase =
	SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
		? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
				auth: { persistSession: false, autoRefreshToken: false },
			})
		: null;
let deactivateRpcMissing = false;

const PRO_ENTITLEMENT = "tickle_the_pig_pro";

interface RcEvent {
	event: {
		type: string;
		app_user_id?: string;
		original_app_user_id?: string;
		entitlement_ids?: string[];
		product_id?: string;
		expiration_at_ms?: number;
		cancel_reason?: string;
		environment?: "SANDBOX" | "PRODUCTION";
	};
}

// The one-time Season Pass consumable (utils/iap.ts PRODUCT_IDS.seasonPass).
// Deliberately NOT mapped to the pro entitlement in RevenueCat — buying the
// pass unlocks the premium *track* for the active season, not the membership.
const SEASON_PASS_PRODUCT = "season_pass";

const ACTIVATING_EVENTS = new Set([
	"INITIAL_PURCHASE",
	"RENEWAL",
	"PRODUCT_CHANGE",
	"NON_RENEWING_PURCHASE",
	"UNCANCELLATION",
]);

const DEACTIVATING_EVENTS = new Set([
	"EXPIRATION",
	"BILLING_ISSUE",
	"REFUND",
	"SUBSCRIPTION_PAUSED",
]);

function shouldDeactivatePro(event: RcEvent["event"]): boolean {
	if (DEACTIVATING_EVENTS.has(event.type)) return true;
	// RevenueCat emits CANCELLATION when auto-renew is turned off while the
	// paid period is still active; only revoke immediately on refund/support
	// revocation or if the entitlement is already expired.
	if (event.type === "CANCELLATION") {
		if (event.cancel_reason === "CUSTOMER_SUPPORT") return true;
		return (
			typeof event.expiration_at_ms === "number" &&
			event.expiration_at_ms <= Date.now()
		);
	}
	return false;
}

Deno.serve(async (req) => {
	// Fail closed if the shared webhook secret or Supabase service client is
	// unconfigured — especially critical with verify_jwt = false.
	if (!RC_AUTH_TOKEN || !supabase) {
		return new Response("Configuration error", { status: 500 });
	}
	// Auth: check shared secret in Authorization header
	const auth = req.headers.get("authorization") || "";
	if (auth !== `Bearer ${RC_AUTH_TOKEN}`) {
		return new Response("Unauthorized", { status: 401 });
	}

	let payload: RcEvent;
	try {
		payload = (await req.json()) as RcEvent;
	} catch {
		return new Response("Bad JSON", { status: 400 });
	}

	const { event } = payload;
	if (!event?.type) {
		return new Response("Missing event.type", { status: 400 });
	}

	// app_user_id is what we set in initIAP via Purchases.configure({ appUserID }).
	// In Tickle the Pig, that's the Supabase user UUID.
	const userId = event.app_user_id || event.original_app_user_id;
	if (!userId) {
		return new Response("Missing app_user_id", { status: 400 });
	}

	const isPro = (event.entitlement_ids || []).includes(PRO_ENTITLEMENT);
	const isSeasonPass = event.product_id === SEASON_PASS_PRODUCT;

	// Season Pass — grant/revoke the premium track for the ACTIVE season.
	// grant_season_pass() reads auth.uid(), which is NULL under the service
	// role, so the webhook writes user_season_progress directly (service role
	// bypasses RLS). Handled BEFORE the entitlement branches: a pass event
	// carries no pro entitlement and must never touch is_vip.
	if (isSeasonPass) {
		// active_season() RETURNS public.seasons (composite) — PostgREST may
		// hand it back as an object or a one-row array; normalize both.
		const { data: seasonData, error: seasonErr } = await supabase.rpc(
			"active_season",
		);
		const season = Array.isArray(seasonData) ? seasonData[0] : seasonData;
		if (seasonErr || !season?.id) {
			console.error("season_pass: no active season", seasonErr);
			// 200, not 5xx: RC retries on failure, and retrying won't conjure
			// an active season. Preseason purchases are a config error to fix
			// by hand, not a transient.
			return new Response("ok no active season", { status: 200 });
		}
		if (ACTIVATING_EVENTS.has(event.type)) {
			const { error } = await supabase
				.from("user_season_progress")
				.upsert(
					{ user_id: userId, season_id: season.id, premium_unlocked: true },
					{ onConflict: "user_id,season_id" },
				);
			if (error) {
				console.error("season_pass grant failed", error);
				return new Response("DB error", { status: 500 });
			}
			return new Response("ok season pass granted", { status: 200 });
		}
		if (event.type === "REFUND") {
			const { error } = await supabase
				.from("user_season_progress")
				.update({ premium_unlocked: false })
				.eq("user_id", userId)
				.eq("season_id", season.id);
			if (error) {
				console.error("season_pass revoke failed", error);
				return new Response("DB error", { status: 500 });
			}
			return new Response("ok season pass revoked", { status: 200 });
		}
		return new Response("ok ignored", { status: 200 });
	}

	if (ACTIVATING_EVENTS.has(event.type) && isPro) {
		// Flip is_vip; season_state()/claim_tier_reward() honor is_vip at read
		// time (migration 20260686 — Slop Club includes the season pass), so
		// no premium_unlocked write is needed here. (An earlier version called
		// dev_unlock_premium() — a no-op under the service role, since that
		// RPC reads auth.uid().)
		const { error } = await supabase
			.from("profiles")
			.update({
				is_vip: true,
				vip_until: event.expiration_at_ms
					? new Date(event.expiration_at_ms).toISOString()
					: null,
			})
			.eq("id", userId);
		if (error) {
			console.error("activate failed", error);
			return new Response("DB error", { status: 500 });
		}
		return new Response("ok activated", { status: 200 });
	}

	if (shouldDeactivatePro(event) && isPro) {
		// Don't stomp an active referral-granted free month of Slop Club.
		// Prefer the single atomic SQL RPC (no TOCTOU race and 1 round-trip
		// instead of 2), falling back cleanly to the 2-step read+update if the
		// RPC migration has not been pushed yet (PGRST202 / 42883).
		if (!deactivateRpcMissing) {
			const { error: rpcErr } = await supabase.rpc("deactivate_revenuecat_vip", {
				p_user_id: userId,
			});
			if (!rpcErr) {
				return new Response("ok deactivated", { status: 200 });
			}
			if (rpcErr.code === "PGRST202" || rpcErr.code === "42883") {
				deactivateRpcMissing = true;
			} else {
				console.error("deactivate failed", rpcErr);
				return new Response("DB error", { status: 500 });
			}
		}
		const { data: prof } = await supabase
			.from("profiles")
			.select("slop_club_grant_until")
			.eq("id", userId)
			.single();
		const grantActive =
			!!prof?.slop_club_grant_until &&
			new Date(prof.slop_club_grant_until).getTime() > Date.now();
		const { error } = await supabase
			.from("profiles")
			.update({
				is_vip: grantActive,
				vip_until: null,
			})
			.eq("id", userId);
		if (error) {
			console.error("deactivate failed", error);
			return new Response("DB error", { status: 500 });
		}
		return new Response("ok deactivated", { status: 200 });
	}

	// TEST_NOTIFICATION, TRANSFER, etc. — acknowledge without changing state
	return new Response("ok ignored", { status: 200 });
});
