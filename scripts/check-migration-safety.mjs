#!/usr/bin/env node
/**
 * Static preflight safety checker for Tickle the Pig Supabase migrations.
 *
 * Catches recurring SQL failure modes mined from repo history:
 *   1. Invalid timestamp filename or version prefix collision
 *   2. Missing ENABLE ROW LEVEL SECURITY on new public tables (or DISABLE RLS)
 *   3. SECURITY DEFINER functions missing fixed `SET search_path`, missing
 *      `REVOKE ... FROM PUBLIC`, or granting execute to PUBLIC
 *   4. User-facing RPCs calling admin-gated `public.send_system_announcement(...)`
 *      (raises `admin_only` and silently rolls back non-admin transactions)
 *   5. Carry-latest-def check: surfaces the latest prior migration defining any
 *      function touched by `CREATE OR REPLACE FUNCTION`
 *
 * Usage:
 *   node scripts/check-migration-safety.mjs <file.sql ...>
 *   npm run db:check-migrations -- supabase/migrations/2026...sql
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const ROOT = process.cwd();
const MIGRATIONS_DIR = path.join(ROOT, "supabase/migrations");
const ALLOWED_ANON_FUNCTIONS = new Set(["season_state"]);
const FILENAME_RE = /^(\d{14})_[a-z0-9_]+\.sql$/;

function listRepoMigrations() {
	if (!fs.existsSync(MIGRATIONS_DIR)) return [];
	return fs
		.readdirSync(MIGRATIONS_DIR)
		.filter((f) => f.endsWith(".sql"))
		.sort();
}

function findLatestPriorDefinition(fnName, currentBasename, allMigrations) {
	const defRe = new RegExp(
		`CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+public\\.${fnName}\\s*\\(`,
		"i",
	);
	let latest = null;
	for (const file of allMigrations) {
		if (file === currentBasename) continue;
		const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
		if (defRe.test(sql)) {
			latest = `supabase/migrations/${file}`;
		}
	}
	return latest;
}

function splitFunctionBlocks(sql) {
	const starts = [
		...sql.matchAll(
			/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.([a-zA-Z0-9_]+)\s*\(/gi,
		),
	];
	return starts.map((match, idx) => ({
		name: match[1],
		isReplace: /OR\s+REPLACE/i.test(match[0]),
		source: sql.slice(match.index, starts[idx + 1]?.index ?? sql.length),
	}));
}

function hasRevoke(sql, fnName) {
	return new RegExp(
		`REVOKE[\\s\\S]{0,220}FUNCTION\\s+public\\.${fnName}\\s*\\(`,
		"i",
	).test(sql);
}

function defaultTargetFiles() {
	try {
		const out = execFileSync(
			"git",
			["status", "--porcelain", "--", "supabase/migrations"],
			{ cwd: ROOT, encoding: "utf8" },
		);
		return out
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean)
			.map((line) => line.replace(/^[A-Z?]+\s+/, "").replace(/^.*->\s*/, ""))
			.filter((f) => f.endsWith(".sql") && fs.existsSync(path.join(ROOT, f)));
	} catch {
		return [];
	}
}

function inspectFile(filePath, allMigrations, repoVersionMap) {
	const absPath = path.resolve(ROOT, filePath);
	const base = path.basename(absPath);
	const errors = [];
	const notices = [];

	if (!fs.existsSync(absPath)) {
		return { errors: [`${filePath}: file does not exist`], notices };
	}

	const match = base.match(FILENAME_RE);
	if (!match) {
		errors.push(
			`${base}: filename must match YYYYMMDDHHMMSS_description.sql (lowercase snake_case)`,
		);
	} else {
		const version = match[1];
		const existing = repoVersionMap.get(version);
		if (existing && existing !== base) {
			errors.push(
				`${base}: timestamp prefix ${version} collides with supabase/migrations/${existing}`,
			);
		}
	}

	const sql = fs.readFileSync(absPath, "utf8");

	if (/DISABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(sql)) {
		errors.push(`${base}: disables row-level security`);
	}

	for (const t of sql.matchAll(
		/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?public\.([a-zA-Z0-9_]+)/gi,
	)) {
		const tableName = t[1];
		const rlsRe = new RegExp(
			`ALTER\\s+TABLE\\s+public\\.${tableName}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`,
			"i",
		);
		if (!rlsRe.test(sql)) {
			errors.push(`${base}: new table public.${tableName} does not enable RLS`);
		}
	}

	for (const g of sql.matchAll(
		/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.([a-zA-Z0-9_]+)\s*\([^;]*?\)\s+TO\s+([^;]+);/gi,
	)) {
		const [, fnName, roles] = g;
		if (/\bPUBLIC\b/.test(roles)) {
			errors.push(`${base}: grants ${fnName} execution to PUBLIC`);
		}
		if (/\banon\b/i.test(roles) && !ALLOWED_ANON_FUNCTIONS.has(fnName)) {
			errors.push(`${base}: grants ${fnName} execution to anon (not allowlisted)`);
		}
	}

	for (const block of splitFunctionBlocks(sql)) {
		const isDefiner = /SECURITY\s+DEFINER/i.test(block.source);
		if (isDefiner) {
			if (!/SET\s+search_path\s*(?:=|TO)/i.test(block.source)) {
				errors.push(
					`${base}: SECURITY DEFINER function public.${block.name} has no fixed SET search_path`,
				);
			}
			if (
				!ALLOWED_ANON_FUNCTIONS.has(block.name) &&
				!hasRevoke(sql, block.name)
			) {
				errors.push(
					`${base}: SECURITY DEFINER function public.${block.name} is not revoked from default roles (add REVOKE ALL ON FUNCTION public.${block.name}(...) FROM PUBLIC, anon;)`,
				);
			}
		}

		// Admin-gated announcement footgun check
		const callsSendAnnouncement =
			/\b(?:PERFORM|SELECT)\s+(?:public\.)?send_system_announcement\s*\(/i.test(
				block.source,
			);
		const looksAdminGated =
			/^(?:admin_|dev_)/i.test(block.name) || /\bis_test\b/i.test(block.source);
		if (callsSendAnnouncement && !looksAdminGated) {
			errors.push(
				`${base}: user-facing function public.${block.name} calls admin-gated send_system_announcement() — this raises 'admin_only' and rolls back non-admin transactions. Inline INSERT INTO public.system_announcements (...) instead.`,
			);
		}

		// Carry-latest-def check
		if (block.isReplace) {
			const prior = findLatestPriorDefinition(block.name, base, allMigrations);
			if (prior) {
				notices.push(
					`${base}: CREATE OR REPLACE public.${block.name} — verify diff against latest prior definition: ${prior}`,
				);
			}
		}
	}

	return { errors, notices };
}

function main() {
	const args = process.argv.slice(2);
	if (args.includes("--help") || args.includes("-h")) {
		console.log(
			"Usage: node scripts/check-migration-safety.mjs [<migration.sql> ...]\n" +
				"With no arguments, inspects modified/untracked files under supabase/migrations/.",
		);
		process.exit(0);
	}

	const targets = args.length > 0 ? args : defaultTargetFiles();
	if (targets.length === 0) {
		console.log("migration safety check: no target or modified migrations to inspect.");
		process.exit(0);
	}

	const allMigrations = listRepoMigrations();
	const repoVersionMap = new Map();
	for (const file of allMigrations) {
		const m = file.match(FILENAME_RE);
		if (m) repoVersionMap.set(m[1], file);
	}

	let totalErrors = 0;
	for (const target of targets) {
		const { errors, notices } = inspectFile(target, allMigrations, repoVersionMap);
		for (const n of notices) {
			console.log(`[notice] ${n}`);
		}
		for (const e of errors) {
			console.error(`[ERROR]  ${e}`);
			totalErrors += 1;
		}
	}

	if (totalErrors > 0) {
		console.error(`\nmigration safety check: FAIL (${totalErrors} error(s))`);
		process.exit(1);
	}
	console.log(`migration safety check: PASS (${targets.length} file(s) inspected)`);
}

main();
