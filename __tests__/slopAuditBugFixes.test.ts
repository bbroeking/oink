import { formatDurationCompact } from "@/utils/duration";
import { toErrandRow } from "@/utils/errands";
import { isValidInteractionEvent } from "@/utils/interactionAnalytics";
import { num } from "@/utils/jsonb";
import { formatBarnTickleTotal } from "@/utils/tickleDisplay";
import { passLadderWindow } from "@/components/season1/almanac/almanacState";
import { verifyAdMobRewardCallback } from "@/supabase/functions/admob-reward-callback/verify";

describe("slop audit verified bug regressions", () => {
	test("formatDurationCompact rolls over 60m boundaries cleanly", () => {
		expect(formatDurationCompact(3590)).toBe("1h");
		expect(formatDurationCompact(7190)).toBe("2h");
		expect(formatDurationCompact(3600)).toBe("1h");
		expect(formatDurationCompact(3660)).toBe("1h 1m");
		expect(formatDurationCompact(90)).toBe("2m");
	});

	test("formatBarnTickleTotal promotes unit when rounding crosses 1000", () => {
		expect(formatBarnTickleTotal(999_500_000, "en-US")).toBe("1B");
		expect(formatBarnTickleTotal(999_999_999, "en-US")).toBe("1B");
		expect(formatBarnTickleTotal(999_500_000_000, "en-US")).toBe("1T");
		expect(formatBarnTickleTotal(1_250_000, "en-US")).toBe("1.3M");
	});

	test("jsonb num() falls back to default for null, empty strings, and booleans", () => {
		expect(num(null, 7)).toBe(7);
		expect(num("", 7)).toBe(7);
		expect(num("   ", 7)).toBe(7);
		expect(num(true, 7)).toBe(7);
		expect(num(false, 7)).toBe(7);
		expect(num("42", 7)).toBe(42);
		expect(num(0, 7)).toBe(0);
	});

	test("toErrandRow rejects null/empty id and preserves null for_wish_no", () => {
		expect(
			toErrandRow({ id: null, pig_id: "rosie", status: "out" }),
		).toBeNull();
		expect(
			toErrandRow({ id: "", pig_id: "rosie", status: "out" }),
		).toBeNull();
		const row = toErrandRow({
			id: 12,
			pig_id: "rosie",
			status: "out",
			for_wish_no: null,
		});
		expect(row).not.toBeNull();
		expect(row?.for_wish_no).toBeNull();
	});

	test("isValidInteractionEvent ignores explicit undefined optional properties", () => {
		expect(
			isValidInteractionEvent({
				eventName: "porch_round_completed",
				surface: "porch_round",
				result: "completed",
				properties: { count: 3, source: undefined },
			}),
		).toBe(true);
	});

	test("passLadderWindow never returns duplicate tiers when no ready/locked tiers remain", () => {
		const mkTier = (tier: number) => ({
			free: {
				tier,
				track: "free" as const,
				reward_type: "tickles",
				reward_value: { amount: 100 },
				display_label: `Tier ${tier}`,
			},
		});
		const tiersByNumber = { 1: mkTier(1), 2: mkTier(2), 3: mkTier(3) };
		const claimed = new Set(["1:free", "2:free", "3:free"]);
		const window = passLadderWindow(tiersByNumber, "free", claimed, 3, 300, 100, 3);
		const ids = window.map((e) => e.tier);
		expect(new Set(ids).size).toBe(ids.length);
		expect(ids).toEqual([1, 2, 3]);
	});

	test("verifyAdMobRewardCallback ignores unsigned trailing query parameters", async () => {
		const keyPair = await crypto.subtle.generateKey(
			{ name: "ECDSA", namedCurve: "P-256" },
			true,
			["sign", "verify"],
		);
		const nowMs = 1_700_000_000_000;
		const attemptId = "11111111-1111-4111-8111-111111111111";
		const signed =
			`ad_unit=unit-1&custom_data=${attemptId}&reward_amount=10&reward_item=tickles&timestamp=${nowMs}&transaction_id=tx-1`;
		const sigBuf = await crypto.subtle.sign(
			{ name: "ECDSA", hash: "SHA-256" },
			keyPair.privateKey,
			new TextEncoder().encode(signed),
		);
		const sigB64Url = Buffer.from(sigBuf)
			.toString("base64")
			.replace(/\+/g, "-")
			.replace(/\//g, "_")
			.replace(/=+$/g, "");

		// Even if an attacker appends unsigned params after &signature=, verification
		// must read only the signed prefix.
		const url = `https://example.com/cb?${signed}&signature=${sigB64Url}&key_id=k1&transaction_id=forged-tx`;
		const res = await verifyAdMobRewardCallback(url, {
			resolveKey: async () => keyPair.publicKey,
			expectedAdUnit: "unit-1",
			expectedRewardAmount: 10,
			expectedRewardItem: "tickles",
			nowMs,
		});
		expect(res.transactionId).toBe("tx-1");
		expect(res.attemptId).toBe(attemptId);

		// If a required field is omitted from the signed prefix and only injected after &signature=,
		// verification must reject it.
		const unsignedOnly =
			`ad_unit=unit-1&reward_amount=10&reward_item=tickles&timestamp=${nowMs}&transaction_id=tx-2`;
		const sig2 = await crypto.subtle.sign(
			{ name: "ECDSA", hash: "SHA-256" },
			keyPair.privateKey,
			new TextEncoder().encode(unsignedOnly),
		);
		const sig2B64Url = Buffer.from(sig2)
			.toString("base64")
			.replace(/\+/g, "-")
			.replace(/\//g, "_")
			.replace(/=+$/g, "");
		const forgedUrl = `https://example.com/cb?${unsignedOnly}&signature=${sig2B64Url}&key_id=k1&custom_data=${attemptId}`;
		await expect(
			verifyAdMobRewardCallback(forgedUrl, {
				resolveKey: async () => keyPair.publicKey,
				expectedAdUnit: "unit-1",
				expectedRewardAmount: 10,
				expectedRewardItem: "tickles",
				nowMs,
			}),
		).rejects.toThrow("invalid_attempt");
	});
});
