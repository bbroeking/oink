const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AdMobRewardCallback {
	attemptId: string;
	transactionId: string;
	adUnit: string;
	rewardAmount: number;
	rewardItem: string;
	timestampMs: number;
}

function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
	const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
	const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
	const binary = atob(padded);
	return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

// WebCrypto verifies ECDSA as fixed-width IEEE-P1363 (r || s). Google's
// verifier signs with SHA256withECDSA and can supply ASN.1 DER, so normalize
// either representation without accepting malformed integers.
export function ecdsaSignatureToP1363(
	signature: Uint8Array
): Uint8Array<ArrayBuffer> {
	if (signature.length === 64) return new Uint8Array(signature);
	if (signature.length < 8 || signature[0] !== 0x30) {
		throw new Error("invalid_signature_encoding");
	}
	let cursor = 1;
	let sequenceLength = signature[cursor++];
	if (sequenceLength & 0x80) {
		const bytes = sequenceLength & 0x7f;
		if (bytes < 1 || bytes > 2) throw new Error("invalid_signature_encoding");
		sequenceLength = 0;
		for (let index = 0; index < bytes; index += 1) {
			sequenceLength = sequenceLength * 256 + signature[cursor++];
		}
	}
	if (cursor + sequenceLength !== signature.length || signature[cursor++] !== 0x02) {
		throw new Error("invalid_signature_encoding");
	}
	const rLength = signature[cursor++];
	const r = signature.slice(cursor, cursor + rLength);
	cursor += rLength;
	if (signature[cursor++] !== 0x02) throw new Error("invalid_signature_encoding");
	const sLength = signature[cursor++];
	const s = signature.slice(cursor, cursor + sLength);
	if (cursor + sLength !== signature.length) throw new Error("invalid_signature_encoding");

	const normalize = (integer: Uint8Array) => {
		let value = integer;
		while (value.length > 32 && value[0] === 0) value = value.slice(1);
		if (value.length > 32) throw new Error("invalid_signature_encoding");
		const out = new Uint8Array(32);
		out.set(value, 32 - value.length);
		return out;
	};
	const out = new Uint8Array(64);
	out.set(normalize(r), 0);
	out.set(normalize(s), 32);
	return out;
}

function signedQuery(url: string): {
	content: string;
	signedParams: URLSearchParams;
	tailParams: URLSearchParams;
} {
	const queryStart = url.indexOf("?");
	const hashStart = queryStart >= 0 ? url.indexOf("#", queryStart) : -1;
	const queryEnd = hashStart >= 0 ? hashStart : url.length;
	const signatureStart = url.indexOf("&signature=", queryStart);
	if (queryStart < 0 || signatureStart < 0 || signatureStart >= queryEnd) {
		throw new Error("missing_signature");
	}
	const content = url.slice(queryStart + 1, signatureStart);
	return {
		content,
		signedParams: new URLSearchParams(content),
		tailParams: new URLSearchParams(url.slice(signatureStart + 1, queryEnd)),
	};
}

export async function verifyAdMobRewardCallback(
	url: string,
	{
		resolveKey,
		expectedAdUnit,
		expectedRewardAmount,
		expectedRewardItem,
		nowMs = Date.now(),
	}: {
		resolveKey: (keyId: string) => Promise<CryptoKey | null>;
		expectedAdUnit: string;
		expectedRewardAmount: number;
		expectedRewardItem: string;
		nowMs?: number;
	}
): Promise<AdMobRewardCallback> {
	const { content, signedParams, tailParams } = signedQuery(url);
	const signatureText = tailParams.get("signature");
	const keyId = tailParams.get("key_id");
	if (!signatureText || !keyId) throw new Error("missing_signature");
	const publicKey = await resolveKey(keyId);
	if (!publicKey) throw new Error("unknown_key");
	const verified = await crypto.subtle.verify(
		{ name: "ECDSA", hash: "SHA-256" },
		publicKey,
		ecdsaSignatureToP1363(decodeBase64Url(signatureText)),
		new TextEncoder().encode(content)
	);
	if (!verified) throw new Error("invalid_signature");

	const attemptId = signedParams.get("custom_data") ?? "";
	const transactionId = signedParams.get("transaction_id") ?? "";
	const adUnit = signedParams.get("ad_unit") ?? "";
	const rewardAmount = Number(signedParams.get("reward_amount"));
	const rewardItem = signedParams.get("reward_item") ?? "";
	const timestampMs = Number(signedParams.get("timestamp"));
	if (!UUID_RE.test(attemptId)) throw new Error("invalid_attempt");
	if (!transactionId || transactionId.length > 200) throw new Error("invalid_transaction");
	if (adUnit !== expectedAdUnit) throw new Error("invalid_ad_unit");
	if (rewardAmount !== expectedRewardAmount) throw new Error("invalid_reward_amount");
	if (rewardItem !== expectedRewardItem) throw new Error("invalid_reward_item");
	if (
		!Number.isSafeInteger(timestampMs) ||
		timestampMs > nowMs + 5 * 60_000 ||
		timestampMs < nowMs - 48 * 60 * 60_000
	) {
		throw new Error("invalid_timestamp");
	}
	return { attemptId, transactionId, adUnit, rewardAmount, rewardItem, timestampMs };
}

export const ADMOB_VERIFIER_KEY_URL =
	"https://www.gstatic.com/admob/reward/verifier-keys.json";

function pemBytes(pem: string): Uint8Array<ArrayBuffer> {
	const base64 = pem.replace(/-----[^-]+-----/g, "").replace(/\s/g, "");
	const binary = atob(base64);
	return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export interface KeyResolverOptions {
	keyUrl?: string;
	ttlMs?: number;
	minRefreshIntervalMs?: number;
	fetchImpl?: typeof fetch;
	now?: () => number;
}

/**
 * Caches Google's AdMob ECDSA verifier keys with:
 * - in-flight promise deduplication (no cold-start thundering herd),
 * - rate-limited force-refresh on unknown keyId (recovers immediately on key
 *   rotation without allowing unknown-keyId DoS against Google's key URL), and
 * - preservation of the last known-good key map if a refresh fails.
 */
export function createGoogleKeyResolver(options: KeyResolverOptions = {}) {
	const keyUrl = options.keyUrl ?? ADMOB_VERIFIER_KEY_URL;
	const ttlMs = options.ttlMs ?? 6 * 60 * 60_000;
	const minRefreshIntervalMs = options.minRefreshIntervalMs ?? 60_000;
	const fetchImpl = options.fetchImpl ?? fetch;
	const now = options.now ?? (() => Date.now());

	let cachedKeys: Map<string, CryptoKey> | null = null;
	let keysExpireAt = 0;
	let lastFetchAt = -Infinity;
	let inflight: Promise<Map<string, CryptoKey>> | null = null;

	const refresh = async (): Promise<Map<string, CryptoKey>> => {
		if (inflight) return inflight;
		const run = (async () => {
			lastFetchAt = now();
			const response = await fetchImpl(keyUrl);
			if (!response.ok) throw new Error("key_fetch_failed");
			const payload = (await response.json()) as {
				keys?: { keyId: string | number; pem: string }[];
			};
			const imported = new Map<string, CryptoKey>();
			for (const key of payload.keys ?? []) {
				imported.set(
					String(key.keyId),
					await crypto.subtle.importKey(
						"spki",
						pemBytes(key.pem),
						{ name: "ECDSA", namedCurve: "P-256" },
						false,
						["verify"]
					)
				);
			}
			cachedKeys = imported;
			keysExpireAt = now() + ttlMs;
			return imported;
		})().finally(() => {
			inflight = null;
		});
		inflight = run;
		return run;
	};

	return async function resolveGoogleKey(keyId: string): Promise<CryptoKey | null> {
		const currentNow = now();
		if (!cachedKeys || currentNow >= keysExpireAt) {
			const keys = await refresh();
			return keys.get(keyId) ?? null;
		}
		const found = cachedKeys.get(keyId);
		if (found) return found;
		// Unknown keyId — force a rate-limited refresh to pick up Google key
		// rotation without waiting up to 6 hours, keeping cachedKeys intact on error.
		if (currentNow - lastFetchAt >= minRefreshIntervalMs) {
			const keys = await refresh();
			return keys.get(keyId) ?? null;
		}
		return null;
	};
}
