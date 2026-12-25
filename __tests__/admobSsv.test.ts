import { webcrypto } from "node:crypto";
import {
	createGoogleKeyResolver,
	verifyAdMobRewardCallback,
} from "@/supabase/functions/admob-reward-callback/verify";

const bytesToBase64Url = (bytes: ArrayBuffer) =>
	Buffer.from(bytes).toString("base64url");

async function makePemKey() {
	const pair = await webcrypto.subtle.generateKey(
		{ name: "ECDSA", namedCurve: "P-256" },
		true,
		["sign", "verify"]
	);
	const spki = await webcrypto.subtle.exportKey("spki", pair.publicKey);
	const b64 = Buffer.from(spki).toString("base64");
	const pem = `-----BEGIN PUBLIC KEY-----\n${b64}\n-----END PUBLIC KEY-----`;
	return { pair, pem };
}

describe("AdMob signed reward callback", () => {
	it("accepts the exact signed query and rejects tampering", async () => {
		Object.defineProperty(global, "crypto", { value: webcrypto, configurable: true });
		const pair = await webcrypto.subtle.generateKey(
			{ name: "ECDSA", namedCurve: "P-256" },
			false,
			["sign", "verify"]
		);
		const now = 1_786_000_000_000;
		const content = [
			"ad_network=123",
			"ad_unit=test-unit",
			"custom_data=00000000-0000-4000-8000-0000000000ad",
			"reward_amount=3",
			"reward_item=personal_tickles",
			`timestamp=${now}`,
			"transaction_id=transaction-1",
			"user_id=",
		].join("&");
		const signature = await webcrypto.subtle.sign(
			{ name: "ECDSA", hash: "SHA-256" },
			pair.privateKey,
			new TextEncoder().encode(content)
		);
		const url = `https://example.test/callback?${content}&signature=${bytesToBase64Url(
			signature
		)}&key_id=7`;
		const options = {
			resolveKey: async (keyId: string) => (keyId === "7" ? pair.publicKey : null),
			expectedAdUnit: "test-unit",
			expectedRewardAmount: 3,
			expectedRewardItem: "personal_tickles",
			nowMs: now,
		};

		expect(await verifyAdMobRewardCallback(url, options)).toMatchObject({
			transactionId: "transaction-1",
			rewardAmount: 3,
		});
		await expect(
			verifyAdMobRewardCallback(url.replace("reward_amount=3", "reward_amount=5"), options)
		).rejects.toThrow("invalid_signature");
	});

	it("deduplicates cold-start key fetches, refreshes on key rotation after throttle, and preserves cache on fetch error", async () => {
		Object.defineProperty(global, "crypto", { value: webcrypto, configurable: true });
		const k1 = await makePemKey();
		const k2 = await makePemKey();
		let clock = 1_000_000;
		let fetchCount = 0;
		let mode: "k1" | "k2" | "error" = "k1";

		const fetchImpl = (async () => {
			fetchCount += 1;
			if (mode === "error") {
				return new Response("upstream error", { status: 502 });
			}
			const keys =
				mode === "k1"
					? [{ keyId: 1, pem: k1.pem }]
					: [
							{ keyId: 1, pem: k1.pem },
							{ keyId: 2, pem: k2.pem },
						];
			return new Response(JSON.stringify({ keys }), { status: 200 });
		}) as unknown as typeof fetch;

		const resolveKey = createGoogleKeyResolver({
			fetchImpl,
			now: () => clock,
			ttlMs: 6 * 60 * 60_000,
			minRefreshIntervalMs: 60_000,
		});

		// Concurrent cold-start requests share one single fetch
		const [a, b] = await Promise.all([resolveKey("1"), resolveKey("1")]);
		expect(a).toBeTruthy();
		expect(b).toBeTruthy();
		expect(fetchCount).toBe(1);

		// Unknown keyId inside 60s throttle does NOT hammer KEY_URL
		clock += 10_000;
		expect(await resolveKey("2")).toBeNull();
		expect(fetchCount).toBe(1);

		// Failed force-refresh after 60s throws key_fetch_failed without poisoning cached key 1
		clock += 60_000;
		mode = "error";
		await expect(resolveKey("2")).rejects.toThrow("key_fetch_failed");
		expect(fetchCount).toBe(2);
		expect(await resolveKey("1")).toBeTruthy(); // still cached!

		// Key rotation recovers immediately after 60s throttle window
		clock += 60_000;
		mode = "k2";
		expect(await resolveKey("2")).toBeTruthy();
		expect(fetchCount).toBe(3);
	});
});
