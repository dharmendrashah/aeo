import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkPullRequest, closedIssues, formatViolations, isAutomationBranch, parseBranch } from "./pr-policy.ts";

const valid = {
	branch: "feat/12-add-report-export",
	title: "feat(web): add report export",
	body: "Adds export.\n\nCloses #12",
};

const rulesOf = (info: Parameters<typeof checkPullRequest>[0]): string[] =>
	checkPullRequest(info).map((violation) => violation.rule);

describe("parseBranch", () => {
	it("reads type, issue number and slug", () => {
		assert.deepEqual(parseBranch("fix/7-null-brand-name"), { type: "fix", issue: 7, slug: "null-brand-name" });
	});

	it("rejects branches without an issue number, a known type, or a kebab-case slug", () => {
		for (const branch of [
			"feat/add-export",
			"feature/12-add-export",
			"feat/12-Add_Export",
			"feat/12-",
			"main",
			"12-add",
		]) {
			assert.equal(parseBranch(branch), null, branch);
		}
	});
});

describe("closedIssues", () => {
	it("finds closing keywords in any case and ignores plain references", () => {
		assert.deepEqual(closedIssues("closes #3, Fixes #4 and RESOLVES #5. See also #6"), [3, 4, 5]);
	});

	it("does not treat a longer number as a match for a shorter one", () => {
		assert.deepEqual(closedIssues("Closes #123"), [123]);
	});
});

describe("checkPullRequest", () => {
	it("accepts a pull request that follows the workflow", () => {
		assert.deepEqual(checkPullRequest(valid), []);
	});

	it("accepts a scope-less title and a breaking-change marker", () => {
		assert.deepEqual(rulesOf({ ...valid, title: "fix!: drop the legacy endpoint" }), []);
	});

	it("skips automation branches entirely", () => {
		assert.equal(isAutomationBranch("dependabot/npm_and_yarn/foo-1.2.3"), true);
		assert.deepEqual(
			checkPullRequest({ branch: "dependabot/npm_and_yarn/foo-1.2.3", title: "Bump foo", body: "" }),
			[],
		);
	});

	it("reports a bad branch name", () => {
		assert.deepEqual(rulesOf({ ...valid, branch: "my-feature" }), ["branch-name"]);
	});

	it("reports a title that is not a conventional commit", () => {
		assert.deepEqual(rulesOf({ ...valid, title: "Add report export" }), ["title-format"]);
		assert.deepEqual(rulesOf({ ...valid, title: "feat:no space" }), ["title-format"]);
	});

	it("reports a title longer than a commit subject should be", () => {
		assert.deepEqual(rulesOf({ ...valid, title: `feat: ${"x".repeat(80)}` }), ["title-length"]);
	});

	it("requires the body to close the issue named in the branch", () => {
		assert.deepEqual(rulesOf({ ...valid, body: "No link here" }), ["linked-issue"]);
		assert.deepEqual(rulesOf({ ...valid, body: "Closes #99" }), ["linked-issue"]);
	});

	it("reports every problem at once", () => {
		assert.deepEqual(rulesOf({ branch: "oops", title: "oops", body: "" }), ["branch-name", "title-format"]);
	});
});

describe("formatViolations", () => {
	it("lists one bullet per violation", () => {
		const text = formatViolations([
			{ rule: "a", message: "first" },
			{ rule: "b", message: "second" },
		]);
		assert.equal(text, "- [a] first\n- [b] second");
	});
});
