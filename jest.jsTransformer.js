"use strict";

const fs = require("node:fs");
const path = require("node:path");
const babelJest = require("babel-jest").default;
const { resolveBabelOptions } = require("jest-expo/src/resolveBabelOptions");

const ROOT = process.cwd();
const RN_JEST_BASE = path.resolve(
	require.resolve("react-native/package.json"),
	"../jest/",
);

const ASSET_EXT_RE =
	/\.(?:png|jpg|jpeg|gif|webp|bmp|svg|mp3|wav|m4a|mp4|ttf|otf|avif|heic)$/;

const existenceCache = new Map();
function existsCached(absPath) {
	let hit = existenceCache.get(absPath);
	if (hit === undefined) {
		hit = fs.existsSync(absPath);
		existenceCache.set(absPath, hit);
	}
	return hit;
}

// Babel AST plugin: rewrites static `require("./...png")` / `require("@/...png")`
// calls (never strings or comments) into `globalThis.__jestAsset("<testUri>")`.
// This avoids ~2,500 per-suite Jest module resolutions and VM compilations for
// generated asset manifests while keeping exact `{ testUri }` shape and `===`
// identity.
function inlineStaticAssetsPlugin({ types: t }) {
	return {
		visitor: {
			CallExpression(nodePath, state) {
				const { callee, arguments: args } = nodePath.node;
				if (
					!t.isIdentifier(callee, { name: "require" }) ||
					args.length !== 1 ||
					!t.isStringLiteral(args[0])
				) {
					return;
				}
				const spec = args[0].value;
				if (
					(!spec.startsWith("./") &&
						!spec.startsWith("../") &&
						!spec.startsWith("@/")) ||
					!ASSET_EXT_RE.test(spec)
				) {
					return;
				}
				const sourcePath = state.filename;
				if (!sourcePath) return;
				const absPath = spec.startsWith("@/")
					? path.join(ROOT, spec.slice(2))
					: path.resolve(path.dirname(sourcePath), spec);
				if (!existsCached(absPath)) return;
				const testUri = path
					.relative(RN_JEST_BASE, absPath)
					.replace(/\\/g, "/");
				nodePath.replaceWith(
					t.callExpression(
						t.memberExpression(
							t.identifier("globalThis"),
							t.identifier("__jestAsset"),
						),
						[t.stringLiteral(testUri)],
					),
				);
			},
		},
	};
}

const baseBabelOpts = resolveBabelOptions(ROOT);
const babelTransformer = babelJest.createTransformer({
	...baseBabelOpts,
	plugins: [...(baseBabelOpts.plugins || []), inlineStaticAssetsPlugin],
});

module.exports = {
	process(sourceText, sourcePath, options) {
		return babelTransformer.process(sourceText, sourcePath, options);
	},
	getCacheKey(sourceText, sourcePath, options) {
		return (
			babelTransformer.getCacheKey(sourceText, sourcePath, options) +
			":inline-assets-ast-v2"
		);
	},
};
