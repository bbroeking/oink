import fs from "fs";
import path from "path";
import { PIG_IDS } from "../utils/pigs";

const ROOT = path.join(__dirname, "..");

describe("approved pig portraits", () => {
	test("every pig has a normalized portrait asset", () => {
		for (const pigId of PIG_IDS) {
			expect(
				fs.existsSync(
					path.join(ROOT, "assets", "images", "pigs", "normalized", `${pigId}.png`)
				)
			).toBe(true);
		}
	});
});
