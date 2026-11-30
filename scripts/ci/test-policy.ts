import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { formatViolations, type Violation } from "./pr-policy.ts";

export interface TestPolicyInput {
	readonly changed: readonly string[];
	readonly exists: (path: string) => boolean;
	readonly body: string;
}

const SOURCE_PATTERN = /^(?:(?:apps|packages)\/[^/]+\/(?:src|scripts)|scripts\/ci|infra)\/.+\.(?:ts|tsx)$/;
const TEST_PATTERN = /\.(?:test|spec)\.(?:ts|tsx|mts)$/;
const E2E_TEST_PATTERN = /^e2e\/(?:tests|bruno)\//;
const USER_FACING_PATTERN = /^apps\/web\/src\/(?:routes|server)\/.+\.(?:ts|tsx)$/;
const ROUTES_PATTERN = /^apps\/web\/src\/routes\//;

const GENERATED_OR_DECLARATIVE: readonly RegExp[] = [/\.d\.ts$/, /\.stories\.tsx?$/, /(?:^|\/)routeTree\.gen\.ts$/];

const NOT_UNIT_TESTABLE: readonly RegExp[] = [
	...GENERATED_OR_DECLARATIVE,
	/(?:^|\/)migrations\//,
	/(?:^|\/)schema-auth\.ts$/,
	/(?:^|\/)index\.ts$/,
	/(?:^|\/)types\.ts$/,
	/(?:^|\/)constants\.ts$/,
	/\.config\.m?ts$/,
	/^packages\/ui\/src\/components\//,
	/^apps\/www\//,
];

const EXEMPTION_PATTERN = /^Test-Exemption:\s*(\S.{9,})$/im;

export function isTestFile(path: string): boolean {
	return TEST_PATTERN.test(path);
}

export function isUnitTestedSource(path: string): boolean {
	return (
		SOURCE_PATTERN.test(path) &&
		!isTestFile(path) &&
		!ROUTES_PATTERN.test(path) &&
		!NOT_UNIT_TESTABLE.some((pattern) => pattern.test(path))
	);
}

export function isUserFacing(path: string): boolean {
	return (
		USER_FACING_PATTERN.test(path) &&
		!isTestFile(path) &&
		!GENERATED_OR_DECLARATIVE.some((pattern) => pattern.test(path))
	);
}

export function siblingTestPaths(path: string): string[] {
	const dot = path.lastIndexOf(".");
	const base = path.slice(0, dot);
	const extension = path.slice(dot + 1);
	return extension === "tsx" ? [`${base}.test.tsx`, `${base}.test.ts`] : [`${base}.test.ts`];
}

export function exemptionReason(body: string): string | null {
	return EXEMPTION_PATTERN.exec(body)?.[1]?.trim() ?? null;
}

export function checkTestPolicy({ changed, exists, body }: TestPolicyInput): Violation[] {
	const violations: Violation[] = [];

	const sources = changed.filter(isUnitTestedSource);
	for (const source of sources) {
		if (!siblingTestPaths(source).some(exists)) {
			violations.push({
				rule: "unit-test-per-file",
				message: `${source} has no unit test. Add ${siblingTestPaths(source)[0]}.`,
			});
		}
	}

	if (sources.length > 0 && !changed.some(isTestFile)) {
		violations.push({
			rule: "tests-change-with-code",
			message: "Source files changed but no test file was added or updated in this pull request.",
		});
	}

	const userFacing = changed.filter(isUserFacing);
	if (userFacing.length > 0 && !changed.some((path) => E2E_TEST_PATTERN.test(path))) {
		violations.push({
			rule: "e2e-for-user-facing-change",
			message: `User-facing code changed (${userFacing[0]}${userFacing.length > 1 ? ` and ${userFacing.length - 1} more` : ""}) without a change under e2e/tests or e2e/bruno.`,
		});
	}

	if (violations.length > 0 && exemptionReason(body) !== null) return [];
	return violations;
}

function changedFiles(baseRef: string): string[] {
	const output = execFileSync("git", ["diff", "--name-only", "--diff-filter=AMR", `${baseRef}...HEAD`], {
		encoding: "utf8",
	});
	return output.split("\n").filter((line) => line.length > 0);
}

function main(): void {
	const baseRef = process.env.BASE_REF ?? "origin/main";
	const body = process.env.PR_BODY ?? "";
	const violations = checkTestPolicy({ changed: changedFiles(baseRef), exists: existsSync, body });
	if (violations.length === 0) {
		const reason = exemptionReason(body);
		console.log(reason ? `Test policy skipped by exemption: ${reason}` : "Test policy satisfied.");
		return;
	}
	console.error(
		`Test policy not satisfied:\n${formatViolations(violations)}\n\n` +
			"Add the tests, or state why none are needed with a line in the PR description: Test-Exemption: <reason>.",
	);
	process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
