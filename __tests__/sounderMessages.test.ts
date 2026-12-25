import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const migration = fs.readFileSync(
	path.join(
		ROOT,
		"supabase/migrations/20260826040000_preset_sounder_messages.sql"
	),
	"utf8"
);

describe("preset Sounder messages", () => {
	it("enforces recipient scope, moderation, state, and duplicate limits on the server", () => {
		expect(migration).toContain("public.are_blocked(caller_id, cm.user_id)");
		expect(migration).toContain("cm.crew_id = my_crew");
		expect(migration).toContain("c.leader_id = caller_id");
		expect(migration).toContain("public.invite_to_crew(p_invitee)");
		expect(migration).toContain("sounder_messages_one_recruit_per_invite_idx");
		expect(migration).toContain("sounder_messages_one_preset_per_feeding_idx");
		expect(migration).toContain("dug_count = 1 AND member_count > 1");
		expect(migration).toContain("'reason', 'bonus_condition_not_met'");
		expect(migration).toContain("'reason', 'already_sent'");
	});

	it("keeps both tables RPC-only and never sends an immediate OS push", () => {
		expect(migration).toContain(
			"REVOKE ALL ON TABLE public.sounder_messages FROM PUBLIC, anon, authenticated"
		);
		expect(migration).toContain(
			"REVOKE ALL ON TABLE public.sounder_message_recipients FROM PUBLIC, anon, authenticated"
		);
		expect(migration).not.toMatch(/GRANT\s+SELECT\s+ON TABLE public\.sounder_/);

		const sendBody = migration.slice(
			migration.indexOf("CREATE OR REPLACE FUNCTION public.send_sounder_coordination"),
			migration.indexOf("CREATE OR REPLACE FUNCTION public.invite_to_crew_with_recruiting")
		);
		const recruitBody = migration.slice(
			migration.indexOf("CREATE OR REPLACE FUNCTION public.invite_to_crew_with_recruiting"),
			migration.indexOf("CREATE OR REPLACE FUNCTION public.my_sounder_messages")
		);
		expect(sendBody).not.toContain("send_push_to_user");
		expect(recruitBody).not.toContain("send_push_to_user");
	});
});
