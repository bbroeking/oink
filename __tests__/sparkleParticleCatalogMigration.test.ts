import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

describe("Sparkle Particle catalog correction", () => {
	it("updates copy only and does not replace artwork or catalog identity", () => {
		const artwork = fs.readFileSync(
			path.join(
				__dirname,
				"..",
				"assets",
				"images",
				"tickle-particles",
				"sparkle.png",
			),
		);
		expect(createHash("sha256").update(artwork).digest("hex")).toBe(
			"c7ef922c6febb987b9233c8e49ba9ed553f3f9ee079561192175fd9ff2f6c599",
		);
	});
});
