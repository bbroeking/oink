import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");

function pngSize(relativePath: string): { width: number; height: number } {
	const bytes = fs.readFileSync(path.join(ROOT, relativePath));
	expect(bytes.subarray(1, 4).toString("ascii")).toBe("PNG");
	return {
		width: bytes.readUInt32BE(16),
		height: bytes.readUInt32BE(20)
	};
}

describe("held-item image tiers", () => {
	const ids = [
		"balloon",
		"coffee_mug",
		"controller",
		"flowers",
		"ice_cream",
		"magic_wand",
		"magnifier",
		"pencil",
		"pizza_slice",
		"toy_sword"
	];

	it.each([128, 256])("ships a %ipx tier for every oversized held item", (tier) => {
		for (const id of ids) {
			expect(pngSize(`assets/images/hats/thumbs/${tier}/${id}.png`)).toEqual({
				width: tier,
				height: tier
			});
		}
	});
});
