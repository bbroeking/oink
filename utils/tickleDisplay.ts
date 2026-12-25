const COMPACT_UNITS = [
	{ value: 1_000_000_000_000, suffix: "T" },
	{ value: 1_000_000_000, suffix: "B" },
	{ value: 1_000_000, suffix: "M" },
] as const;

/**
 * The Barn's earned stamp is intentionally compact. Preserve the exact
 * localized total through six digits, then use a deterministic abbreviation
 * from 1M so the numeral never outgrows its one role (`numeralLg`) — the
 * repository's layout contract forbids platform shrink-to-fit text. The Me
 * surfaces continue to render the unabridged lifetime value.
 */
export function formatBarnTickleTotal(
	total: number,
	locale?: Intl.LocalesArgument,
): string {
	const wholeTotal = Number.isFinite(total) ? Math.max(0, Math.floor(total)) : 0;
	if (wholeTotal < 1_000_000) return wholeTotal.toLocaleString(locale);

	let unitIndex = COMPACT_UNITS.findIndex(({ value }) => wholeTotal >= value);
	if (unitIndex < 0) unitIndex = COMPACT_UNITS.length - 1;
	let unit = COMPACT_UNITS[unitIndex];
	let scaled = wholeTotal / unit.value;
	// If rounding at 0-decimal precision crosses 1000 (e.g. 999.5M -> 1000M),
	// promote to the next larger compact unit so it renders as "1B" not "1,000M".
	if (scaled >= 10 && Math.round(scaled) >= 1000 && unitIndex > 0) {
		unit = COMPACT_UNITS[unitIndex - 1];
		scaled = wholeTotal / unit.value;
	}
	const precision = scaled < 10 ? 1 : 0;
	const compact = scaled.toLocaleString(locale, {
		minimumFractionDigits: 0,
		maximumFractionDigits: precision,
	});
	return `${compact}${unit.suffix}`;
}
