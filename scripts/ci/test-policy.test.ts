import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	checkTestPolicy,
	exemptionReason,
	isTestFile,
	isUnitTestedSource,
	isUserFacing,
	siblingTestPaths,
} from "./test-policy.ts";

const none = (): boolean => false;
const only =
	(...paths: string[]) =>
	(path: string): boolean =>
		paths.includes(path);

const rules = (input: Parameters<typeof checkTestPolicy>[0]): string[] =>
	checkTestPolicy(input).map((violation) => violation.rule);

describe("isUnitTestedSource", () => {
	it("requires tests for application and package source", () => {
		assert.equal(isUnitTestedSource("packages/lib/src/usage/cost.ts"), true);
		assert.equal(isUnitTestedSource("apps/web/src/components/nav-user.tsx"), true);
		assert.equal(isUnitTestedSource("scripts/ci/pr-policy.ts"), true);
	});

	it("excludes tests, declarations, generated files, barrels, types and config", () => {
		for (const path of [
			"packages/lib/src/usage/cost.test.ts",
			"apps/web/src/env.d.ts",
			"apps/web/src/routeTree.gen.ts",
			"packages/lib/src/db/migrations/0001_init.ts",
			"packages/lib/src/index.ts",
			"packages/config/src/types.ts",
			"packages/config/src/constants.ts",
			"apps/web/vite.config.ts",
			"packages/ui/src/components/button.tsx",
			"apps/www/src/lib/docs.ts",
			"apps/web/src/stories/login.stories.tsx",
			"README.md",
		]) {
			assert.equal(isUnitTestedSource(path), false, path);
		}
	});

	it("leaves routes to end-to-end tests", () => {
		assert.equal(isUnitTestedSource("apps/web/src/routes/auth/login.tsx"), false);
	});
});

describe("isUserFacing", () => {
	it("covers routes and server functions but not their tests or generated files", () => {
		assert.equal(isUserFacing("apps/web/src/routes/auth/login.tsx"), true);
		assert.equal(isUserFacing("apps/web/src/server/brands.ts"), true);
		assert.equal(isUserFacing("apps/web/src/server/brands.test.ts"), false);
		assert.equal(isUserFacing("apps/web/src/routeTree.gen.ts"), false);
		assert.equal(isUserFacing("packages/lib/src/usage/cost.ts"), false);
	});
});

describe("siblingTestPaths", () => {
	it("names the test beside the file, allowing a .ts test for a .tsx component", () => {
		assert.deepEqual(siblingTestPaths("a/b/cost.ts"), ["a/b/cost.test.ts"]);
		assert.deepEqual(siblingTestPaths("a/b/nav.tsx"), ["a/b/nav.test.tsx", "a/b/nav.test.ts"]);
	});
});

describe("isTestFile", () => {
	it("recognises unit and end-to-end test names", () => {
		assert.equal(isTestFile("a/cost.test.ts"), true);
		assert.equal(isTestFile("e2e/tests/local/login.spec.ts"), true);
		assert.equal(isTestFile("a/cost.ts"), false);
	});
});

describe("exemptionReason", () => {
	it("reads a stated reason", () => {
		assert.equal(
			exemptionReason("text\nTest-Exemption: pure rename, behavior unchanged\n"),
			"pure rename, behavior unchanged",
		);
	});

	it("rejects an empty or token reason", () => {
		assert.equal(exemptionReason("Test-Exemption:"), null);
		assert.equal(exemptionReason("Test-Exemption: n/a"), null);
		assert.equal(exemptionReason("no exemption here"), null);
	});
});

describe("checkTestPolicy", () => {
	const source = "packages/lib/src/usage/cost.ts";
	const test = "packages/lib/src/usage/cost.test.ts";

	it("passes when nothing testable changed", () => {
		assert.deepEqual(rules({ changed: ["README.md", ".github/workflows/build.yaml"], exists: none, body: "" }), []);
	});

	it("passes when a source file changes with its test", () => {
		assert.deepEqual(rules({ changed: [source, test], exists: only(test), body: "" }), []);
	});

	it("fails when a changed source file has no test", () => {
		assert.deepEqual(rules({ changed: [source], exists: none, body: "" }), [
			"unit-test-per-file",
			"tests-change-with-code",
		]);
	});

	it("accepts an existing test even if it was not touched, but still wants some test change", () => {
		assert.deepEqual(rules({ changed: [source], exists: only(test), body: "" }), ["tests-change-with-code"]);
	});

	it("requires an end-to-end change for user-facing code", () => {
		const route = "apps/web/src/routes/auth/login.tsx";
		assert.deepEqual(rules({ changed: [route, test], exists: none, body: "" }), ["e2e-for-user-facing-change"]);
		assert.deepEqual(rules({ changed: [route, "e2e/tests/shared/login.spec.ts"], exists: none, body: "" }), []);
	});

	it("is waived by an explicit, reasoned exemption", () => {
		const body = "Test-Exemption: behavior-preserving rename covered by existing suites";
		assert.deepEqual(rules({ changed: [source], exists: none, body }), []);
	});
});
