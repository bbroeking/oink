import { resolveRestingAnimation } from "../components/ui/pigRendererContract";

describe("pig renderer contract", () => {
	test("a seated surface replaces only a standing idle", () => {
		expect(resolveRestingAnimation("sit", "idle")).toBe("sit");
		expect(resolveRestingAnimation("sit", "idle", "content")).toBe("sit");
		expect(resolveRestingAnimation("sit", "idle", "sad")).toBe("idle");
		expect(resolveRestingAnimation("sit", "idle", "tired")).toBe("idle");
		expect(resolveRestingAnimation("sit", "bounce", "content")).toBe("bounce");
		expect(resolveRestingAnimation("stand", "idle", "content")).toBe("idle");
	});
});
