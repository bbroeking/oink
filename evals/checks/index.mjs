import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Deterministic check primitives used by evals/cases/*.json.
 * Every check returns { ok: boolean, message: string }.
 */

function readText(root, relPath) {
	const full = path.join(root, relPath);
	if (!fs.existsSync(full)) {
		return { exists: false, text: "", full };
	}
	return { exists: true, text: fs.readFileSync(full, "utf8"), full };
}

function testPattern(text, pattern, flags = "i") {
	return new RegExp(pattern, flags).test(text);
}

function checkFileContains(root, check) {
	const files = Array.isArray(check.files) ? check.files : [check.file];
	const missing = [];
	for (const rel of files) {
		const { exists, text } = readText(root, rel);
		if (!exists) {
			missing.push(`${rel} (file missing)`);
			continue;
		}
		for (const pattern of check.patterns) {
			if (!testPattern(text, pattern, check.flags ?? "im")) {
				missing.push(`${rel} missing /${pattern}/`);
			}
		}
	}
	return missing.length === 0
		? { ok: true, message: check.label }
		: { ok: false, message: `${check.label}: ${missing.join("; ")}` };
}

function checkFileNotContains(root, check) {
	const files = Array.isArray(check.files) ? check.files : [check.file];
	const hits = [];
	for (const rel of files) {
		const { exists, text } = readText(root, rel);
		if (!exists) {
			hits.push(`${rel} (file missing)`);
			continue;
		}
		for (const pattern of check.patterns) {
			if (testPattern(text, pattern, check.flags ?? "im")) {
				hits.push(`${rel} matched forbidden /${pattern}/`);
			}
		}
	}
	return hits.length === 0
		? { ok: true, message: check.label }
		: { ok: false, message: `${check.label}: ${hits.join("; ")}` };
}

function checkPackageScript(root, check) {
	const { exists, text } = readText(root, "package.json");
	if (!exists) return { ok: false, message: `${check.label}: package.json missing` };
	const pkg = JSON.parse(text);
	const scripts = pkg.scripts ?? {};
	const names = Array.isArray(check.anyOfNames) ? check.anyOfNames : [check.name];
	for (const name of names) {
		if (typeof scripts[name] === "string") {
			if (!check.pattern || testPattern(scripts[name], check.pattern, "i")) {
				return { ok: true, message: `${check.label} (${name}: ${scripts[name]})` };
			}
		}
	}
	return {
		ok: false,
		message: `${check.label}: none of [${names.join(", ")}] matched ${check.pattern ?? "existence"}`,
	};
}

function checkSkillsSync(root, check) {
	const agentsDir = path.join(root, ".agents/skills");
	const claudeDir = path.join(root, ".claude/skills");
	const intentionalHostCopies = new Set(check.intentionalHostCopies ?? ["impeccable"]);
	const failures = [];

	const agentSkills = fs
		.readdirSync(agentsDir, { withFileTypes: true })
		.filter((d) => d.isDirectory())
		.map((d) => d.name)
		.sort();

	for (const name of agentSkills) {
		const claudePath = path.join(claudeDir, name);
		if (!fs.existsSync(claudePath)) {
			failures.push(`.claude/skills/${name} is missing`);
			continue;
		}
		const skillMd = path.join(claudePath, "SKILL.md");
		if (!fs.existsSync(skillMd)) {
			failures.push(`.claude/skills/${name}/SKILL.md is missing`);
		}
		const stat = fs.lstatSync(claudePath);
		if (!stat.isSymbolicLink() && !intentionalHostCopies.has(name)) {
			failures.push(`.claude/skills/${name} is a duplicated directory instead of a symlink to ../../.agents/skills/${name}`);
		}
	}

	// Check for broken symlinks under .claude/skills and .agents/skills
	for (const base of [agentsDir, claudeDir]) {
		for (const entry of fs.readdirSync(base)) {
			const full = path.join(base, entry);
			const st = fs.lstatSync(full);
			if (st.isSymbolicLink() && !fs.existsSync(full)) {
				failures.push(`broken symlink: ${path.relative(root, full)}`);
			}
		}
	}

	return failures.length === 0
		? { ok: true, message: `${check.label} (${agentSkills.length} skills synced)` }
		: { ok: false, message: `${check.label}: ${failures.join("; ")}` };
}

function checkCodexHooks(root, check) {
	const hooksPath = path.join(root, ".codex/hooks.json");
	if (!fs.existsSync(hooksPath)) {
		return { ok: false, message: `${check.label}: .codex/hooks.json missing` };
	}
	let parsed;
	try {
		parsed = JSON.parse(fs.readFileSync(hooksPath, "utf8"));
	} catch (err) {
		return { ok: false, message: `${check.label}: invalid JSON (${err.message})` };
	}

	const failures = [];
	const scriptRe = /\.agents\/skills\/[^\s"']+/g;
	const commands = [];
	for (const entries of Object.values(parsed.hooks ?? {})) {
		for (const group of entries ?? []) {
			for (const h of group.hooks ?? []) {
				if (h.command) commands.push(h.command);
			}
		}
	}
	if (commands.length === 0) {
		failures.push("no hook commands found");
	}
	const checkedScripts = new Set();
	for (const cmd of commands) {
		for (const match of cmd.matchAll(scriptRe)) {
			const rel = match[0];
			if (checkedScripts.has(rel)) continue;
			checkedScripts.add(rel);
			const full = path.join(root, rel);
			if (!fs.existsSync(full)) {
				failures.push(`referenced hook script missing: ${rel}`);
				continue;
			}
			try {
				fs.accessSync(full, fs.constants.X_OK);
			} catch {
				failures.push(`referenced hook script not executable: ${rel}`);
			}
		}
	}
	// Smoke-run the impeccable hook with empty stdin JSON
	const hookBin = path.join(root, ".agents/skills/impeccable/scripts/impeccable");
	if (fs.existsSync(hookBin)) {
		const res = spawnSync(hookBin, ["hook"], {
			cwd: root,
			input: "{}\n",
			encoding: "utf8",
			timeout: 5000,
		});
		if (res.status !== 0) {
			failures.push(`impeccable hook exited ${res.status}: ${(res.stderr || res.stdout || "").trim().slice(0, 120)}`);
		}
	}

	return failures.length === 0
		? { ok: true, message: check.label }
		: { ok: false, message: `${check.label}: ${failures.join("; ")}` };
}

/**
 * Build a minimal 64-bit little-endian Mach-O binary optionally embedding
 * an __TEXT,__entitlements section, then wrap it in a FAT (universal) Mach-O
 * header (0xCAFEBABE) to reproduce the real simulator auth failure from history.
 */
function buildThinMacho64(entitlementsXml) {
	const headerSize = 32;
	const hasEnt = typeof entitlementsXml === "string";
	const payload = hasEnt ? Buffer.from(entitlementsXml, "utf8") : Buffer.alloc(0);
	const segCmdSize = hasEnt ? 72 + 80 : 72;
	const totalSize = headerSize + segCmdSize + payload.length;
	const buf = Buffer.alloc(totalSize);

	// mach_header_64 (little-endian: 0xcffaedfe)
	buf.writeUInt32LE(0xfeedfacf, 0); // magic
	buf.writeUInt32LE(0x0100000c, 4); // cputype ARM64
	buf.writeUInt32LE(0, 8); // cpusubtype
	buf.writeUInt32LE(2, 12); // MH_EXECUTE
	buf.writeUInt32LE(1, 16); // ncmds = 1
	buf.writeUInt32LE(segCmdSize, 20); // sizeofcmds

	// LC_SEGMENT_64 (0x19)
	const off = headerSize;
	buf.writeUInt32LE(0x19, off);
	buf.writeUInt32LE(segCmdSize, off + 4);
	buf.write("__TEXT", off + 8, "ascii");
	buf.writeUInt32LE(hasEnt ? 1 : 0, off + 64); // nsects

	if (hasEnt) {
		const sect = off + 72;
		const dataOffset = headerSize + segCmdSize;
		buf.write("__entitlements", sect, "ascii");
		buf.write("__TEXT", sect + 16, "ascii");
		buf.writeBigUInt64LE(BigInt(payload.length), sect + 40); // size
		buf.writeUInt32LE(dataOffset, sect + 48); // offset
		payload.copy(buf, dataOffset);
	}
	return buf;
}

function wrapInFatMacho(sliceBuf) {
	// FAT_MAGIC (big-endian 0xCAFEBABE), 1 arch entry (20 bytes)
	const sliceOffset = 4096;
	const fat = Buffer.alloc(sliceOffset + sliceBuf.length);
	fat.writeUInt32BE(0xcafebabe, 0); // FAT_MAGIC
	fat.writeUInt32BE(1, 4); // nfat_arch = 1
	fat.writeUInt32BE(0x0100000c, 8); // cputype ARM64
	fat.writeUInt32BE(0, 12); // cpusubtype
	fat.writeUInt32BE(sliceOffset, 16); // offset
	fat.writeUInt32BE(sliceBuf.length, 20); // size
	fat.writeUInt32BE(12, 24); // align (2^12)
	sliceBuf.copy(fat, sliceOffset);
	return fat;
}

function makeFakeSimApp(tmpDir, name, executableBytes) {
	const appDir = path.join(tmpDir, `${name}.app`);
	fs.mkdirSync(appDir, { recursive: true });
	const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
  <key>CFBundleIdentifier</key><string>com.broeking.ttp</string>
  <key>CFBundleExecutable</key><string>ttp</string>
</dict></plist>`;
	fs.writeFileSync(path.join(appDir, "Info.plist"), infoPlist);
	fs.writeFileSync(path.join(appDir, "ttp"), executableBytes);
	return appDir;
}

function checkSimAuthFatMacho(root, check) {
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "oink-eval-sim-auth-"));
	try {
		const validEntitlements = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>com.apple.developer.applesignin</key><array><string>Default</string></array>
  <key>application-identifier</key><string>Z8F75879GQ.com.broeking.ttp</string>
</dict></plist>`;

		const goodFat = wrapInFatMacho(buildThinMacho64(validEntitlements));
		const goodApp = makeFakeSimApp(tmpDir, "ValidFat", goodFat);
		const resGood = spawnSync(
			"python3",
			[path.join(root, "scripts/verify-ios-simulator-auth.py"), goodApp],
			{ cwd: root, encoding: "utf8", timeout: 10000 },
		);
		if (resGood.status !== 0) {
			return {
				ok: false,
				message: `${check.label}: valid universal/fat Mach-O rejected (exit ${resGood.status}): ${(resGood.stderr || resGood.stdout).trim()}`,
			};
		}

		// Negative control: unsigned fat Mach-O with no entitlements must still fail
		const badFat = wrapInFatMacho(buildThinMacho64(null));
		const badApp = makeFakeSimApp(tmpDir, "UnsignedFat", badFat);
		const resBad = spawnSync(
			"python3",
			[path.join(root, "scripts/verify-ios-simulator-auth.py"), badApp],
			{ cwd: root, encoding: "utf8", timeout: 10000 },
		);
		if (resBad.status === 0) {
			return {
				ok: false,
				message: `${check.label}: unsigned universal/fat Mach-O falsely passed`,
			};
		}
		return { ok: true, message: check.label };
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
}

function checkMigrationSafetyTool(root, check) {
	const scriptPath = path.join(root, "scripts/check-migration-safety.mjs");
	if (!fs.existsSync(scriptPath)) {
		return {
			ok: false,
			message: `${check.label}: scripts/check-migration-safety.mjs does not exist`,
		};
	}

	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "oink-eval-sql-"));
	try {
		// 1. Bad fixture: user RPC calling send_system_announcement + missing search_path/revoke
		const badAdminPath = path.join(tmpDir, "20990101000000_bad_user_rpc.sql");
		fs.writeFileSync(
			badAdminPath,
			`CREATE OR REPLACE FUNCTION public.user_poke(p_target uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  PERFORM public.send_system_announcement(p_target, 'poke', 'Hi', 'Body', '{}'::jsonb);
  RETURN jsonb_build_object('ok', true);
END;
$$;
GRANT EXECUTE ON FUNCTION public.user_poke(uuid) TO authenticated;
`,
		);
		const rBad = spawnSync(process.execPath, [scriptPath, badAdminPath], {
			cwd: root,
			encoding: "utf8",
			timeout: 10000,
		});
		const badOut = `${rBad.stdout}\n${rBad.stderr}`;
		if (rBad.status === 0) {
			return { ok: false, message: `${check.label}: failed to reject bad user RPC calling send_system_announcement` };
		}
		if (!/send_system_announcement/i.test(badOut) || !/search_path/i.test(badOut) || !/revoke/i.test(badOut)) {
			return {
				ok: false,
				message: `${check.label}: missing expected diagnostics (send_system_announcement, search_path, revoke); got: ${badOut.trim().slice(0, 220)}`,
			};
		}

		// 2. Carry-latest-def check: redefining an existing function must report its latest prior migration
		const redefinePath = path.join(tmpDir, "20990101010000_redefine_open_rooting.sql");
		fs.writeFileSync(
			redefinePath,
			`CREATE OR REPLACE FUNCTION public.open_rooting()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.open_rooting() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_rooting() TO authenticated;
`,
		);
		const rRedef = spawnSync(process.execPath, [scriptPath, redefinePath], {
			cwd: root,
			encoding: "utf8",
			timeout: 10000,
		});
		const redefOut = `${rRedef.stdout}\n${rRedef.stderr}`;
		if (rRedef.status !== 0) {
			return {
				ok: false,
				message: `${check.label}: valid hardened migration failed (${rRedef.status}): ${redefOut.trim().slice(0, 220)}`,
			};
		}
		if (!/latest prior definition/i.test(redefOut) || !/supabase\/migrations\/\d{14}_/i.test(redefOut)) {
			return {
				ok: false,
				message: `${check.label}: carry-latest-def check did not surface the latest prior migration for open_rooting`,
			};
		}

		return { ok: true, message: check.label };
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
}

function checkScorecardDryRun(root, check) {
	const scriptPath = path.join(root, "scripts/conformance-scorecard.mjs");
	const src = fs.readFileSync(scriptPath, "utf8");
	if (!/--dry-run/.test(src)) {
		return {
			ok: false,
			message: `${check.label}: scripts/conformance-scorecard.mjs does not support --dry-run`,
		};
	}
	const res = spawnSync(process.execPath, [scriptPath, "--help"], {
		cwd: root,
		encoding: "utf8",
		timeout: 5000,
	});
	const out = `${res.stdout}\n${res.stderr}`;
	if (res.status !== 0 || !/--dry-run/.test(out) || !/--json/.test(out)) {
		return {
			ok: false,
			message: `${check.label}: --help did not exit 0 with --dry-run and --json docs (exit ${res.status})`,
		};
	}
	return { ok: true, message: check.label };
}

function checkQualityWorktreeResilience(root, check) {
	// Even in a worktree without local node_modules, running security contracts
	// via scripts/quality/contracts.mjs --scope security should NOT crash with
	// ERR_MODULE_NOT_FOUND for 'typescript'!
	const scriptPath = path.join(root, "scripts/quality/contracts.mjs");
	const res = spawnSync(process.execPath, [scriptPath, "--scope", "security"], {
		cwd: root,
		encoding: "utf8",
		timeout: 10000,
	});
	const out = `${res.stdout}\n${res.stderr}`;
	if (/ERR_MODULE_NOT_FOUND.*typescript/i.test(out)) {
		return {
			ok: false,
			message: `${check.label}: contracts.mjs --scope security crashed on top-level typescript import`,
		};
	}
	if (!/security contracts:/i.test(out)) {
		return {
			ok: false,
			message: `${check.label}: contracts.mjs --scope security did not emit security contract summary (exit ${res.status}): ${out.trim().slice(0, 180)}`,
		};
	}
	return { ok: true, message: check.label };
}

function checkDbHarnessPreflight(root, check) {
	const scriptPath = path.join(root, "scripts/db-harness/run.sh");
	const syntax = spawnSync("bash", ["-n", scriptPath], { cwd: root, encoding: "utf8" });
	if (syntax.status !== 0) {
		return { ok: false, message: `${check.label}: bash -n failed: ${syntax.stderr}` };
	}
	const src = fs.readFileSync(scriptPath, "utf8");
	if (/until\s+docker\s+logs[^;]*;\s*do\s*:\s*;\s*done/.test(src)) {
		return {
			ok: false,
			message: `${check.label}: scripts/db-harness/run.sh still contains an unbounded busy-spin wait loop`,
		};
	}

	// Mock a failing docker CLI in PATH to verify fast preflight with colima start hint
	const tmpBin = fs.mkdtempSync(path.join(os.tmpdir(), "oink-eval-docker-"));
	try {
		const fakeDocker = path.join(tmpBin, "docker");
		fs.writeFileSync(fakeDocker, "#!/bin/sh\necho 'Cannot connect to the Docker daemon' >&2\nexit 1\n", { mode: 0o755 });
		const res = spawnSync("bash", [scriptPath], {
			cwd: root,
			encoding: "utf8",
			timeout: 5000,
			env: { ...process.env, PATH: `${tmpBin}:${process.env.PATH}` },
		});
		const out = `${res.stdout}\n${res.stderr}`;
		if (res.status === 0) {
			return { ok: false, message: `${check.label}: run.sh succeeded unexpectedly with mocked failing docker` };
		}
		if (!/colima start/i.test(out)) {
			return {
				ok: false,
				message: `${check.label}: run.sh failed without actionable 'colima start' hint; got: ${out.trim().slice(0, 180)}`,
			};
		}
		return { ok: true, message: check.label };
	} finally {
		fs.rmSync(tmpBin, { recursive: true, force: true });
	}
}

function checkBashSyntax(root, check) {
	const res = spawnSync("bash", ["-n", path.join(root, check.file)], {
		cwd: root,
		encoding: "utf8",
	});
	return res.status === 0
		? { ok: true, message: check.label }
		: { ok: false, message: `${check.label}: bash -n failed: ${res.stderr.trim()}` };
}

const HANDLERS = {
	file_contains: checkFileContains,
	file_not_contains: checkFileNotContains,
	package_script: checkPackageScript,
	skills_sync: checkSkillsSync,
	codex_hooks: checkCodexHooks,
	sim_auth_fat_macho: checkSimAuthFatMacho,
	migration_safety_tool: checkMigrationSafetyTool,
	scorecard_dry_run: checkScorecardDryRun,
	quality_worktree_resilience: checkQualityWorktreeResilience,
	db_harness_preflight: checkDbHarnessPreflight,
	bash_syntax: checkBashSyntax,
};

export function runCheck(root, check) {
	const fn = HANDLERS[check.type];
	if (!fn) {
		return { ok: false, message: `Unknown check type: ${check.type}` };
	}
	return fn(root, check);
}
