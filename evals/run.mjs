#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { runCheck } from "./checks/index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CASES_DIR = path.join(__dirname, "cases");

function parseArgs(argv) {
	const caseIdx = argv.indexOf("--case");
	return {
		verbose: argv.includes("--verbose") || argv.includes("-v"),
		json: argv.includes("--json"),
		caseFilter: caseIdx >= 0 ? argv[caseIdx + 1] : null,
	};
}

function loadCases(filter) {
	const files = fs
		.readdirSync(CASES_DIR)
		.filter((f) => f.endsWith(".json"))
		.sort();
	const cases = files.map((f) => JSON.parse(fs.readFileSync(path.join(CASES_DIR, f), "utf8")));
	if (!filter) return cases;
	return cases.filter((c) => c.id.includes(filter) || c.focus.toLowerCase().includes(filter.toLowerCase()));
}

function evaluateCase(testCase) {
	const results = testCase.checks.map((check) => ({
		type: check.type,
		...runCheck(ROOT, check),
	}));
	const passedChecks = results.filter((r) => r.ok).length;
	return {
		id: testCase.id,
		title: testCase.title,
		focus: testCase.focus,
		passed: passedChecks === results.length,
		passedChecks,
		totalChecks: results.length,
		results,
	};
}

function pad(str, width) {
	const s = String(str);
	return s.length >= width ? s : s + " ".repeat(width - s.length);
}

function printTable(report, verbose) {
	console.log("Tickle the Pig (oink) — Agent History Eval Suite\n");
	const header = `${pad("Status", 8)} ${pad("Checks", 8)} ${pad("Focus", 20)} ${pad("Case ID", 42)} Title`;
	console.log(header);
	console.log("-".repeat(header.length + 24));
	for (const c of report.cases) {
		const status = c.passed ? "PASS" : "FAIL";
		const ratio = `${c.passedChecks}/${c.totalChecks}`;
		console.log(`${pad(status, 8)} ${pad(ratio, 8)} ${pad(c.focus, 20)} ${pad(c.id, 42)} ${c.title}`);
		if (verbose || !c.passed) {
			for (const r of c.results) {
				if (!r.ok || verbose) {
					console.log(`    ${r.ok ? "[ok]  " : "[FAIL]"} ${r.message}`);
				}
			}
		}
	}
	console.log("-".repeat(header.length + 24));
	console.log(
		`Score: ${report.passedCases}/${report.totalCases} cases passed (${report.passedChecks}/${report.totalChecks} checks, ${report.casePercent}%)`,
	);
}

const args = parseArgs(process.argv.slice(2));
const cases = loadCases(args.caseFilter);
if (cases.length === 0) {
	console.error(`No eval cases matched filter: ${args.caseFilter}`);
	process.exit(2);
}

const evaluated = cases.map(evaluateCase);
const passedCases = evaluated.filter((c) => c.passed).length;
const passedChecks = evaluated.reduce((sum, c) => sum + c.passedChecks, 0);
const totalChecks = evaluated.reduce((sum, c) => sum + c.totalChecks, 0);
const report = {
	passedCases,
	totalCases: evaluated.length,
	casePercent: Math.round((passedCases / evaluated.length) * 100),
	passedChecks,
	totalChecks,
	checkPercent: Math.round((passedChecks / totalChecks) * 100),
	cases: evaluated,
};

if (args.json) {
	console.log(JSON.stringify(report, null, 2));
} else {
	printTable(report, args.verbose);
}

process.exit(passedCases === evaluated.length ? 0 : 1);
