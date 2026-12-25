import { formatBarnTickleTotal } from "../utils/tickleDisplay";

describe("Barn Tickle total", () => {
	it.each([
		[0, "0"],
		[9_999, "9,999"],
		[10_000, "10,000"],
		[999_999, "999,999"],
		[1_000_000, "1M"],
		[1_250_000, "1.3M"],
		[12_500_000, "13M"],
	])("formats %i as %s", (value, expected) => {
		expect(formatBarnTickleTotal(value, "en-US")).toBe(expected);
	});
});
