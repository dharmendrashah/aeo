import { fileURLToPath } from "node:url";

export const CHANGE_TYPES = ["feat", "fix", "chore", "docs", "refactor", "test", "ci", "perf", "build"] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];

export interface PullRequestInfo {
	readonly branch: string;
	readonly title: string;
	readonly body: string;
}

export interface Violation {
	readonly rule: string;
	readonly message: string;
}

export interface ParsedBranch {
	readonly type: ChangeType;
	readonly issue: number;
	readonly slug: string;
}

const TYPES_PATTERN = CHANGE_TYPES.join("|");
const BRANCH_PATTERN = new RegExp(`^(${TYPES_PATTERN})/(\\d+)-([a-z0-9]+(?:-[a-z0-9]+)*)$`);
const TITLE_PATTERN = new RegExp(`^(${TYPES_PATTERN})(\\([a-z0-9-]+\\))?!?: \\S.*$`);
const CLOSES_PATTERN = /\b(?:closes|fixes|resolves)\s+#(\d+)\b/gi;
const MAX_TITLE_LENGTH = 72;
const AUTOMATION_BRANCH_PREFIXES = ["dependabot/"] as const;

export function isAutomationBranch(branch: string): boolean {
	return AUTOMATION_BRANCH_PREFIXES.some((prefix) => branch.startsWith(prefix));
}

export function parseBranch(branch: string): ParsedBranch | null {
	const match = BRANCH_PATTERN.exec(branch);
	if (!match) return null;
	const [, type, issue, slug] = match;
	if (type === undefined || issue === undefined || slug === undefined) return null;
	return { type: type as ChangeType, issue: Number(issue), slug };
}

export function closedIssues(body: string): number[] {
	return [...body.matchAll(CLOSES_PATTERN)].map((match) => Number(match[1]));
}

export function checkPullRequest(info: PullRequestInfo): Violation[] {
	if (isAutomationBranch(info.branch)) return [];

	const violations: Violation[] = [];
	const branch = parseBranch(info.branch);

	if (!branch) {
		violations.push({
			rule: "branch-name",
			message: `Branch "${info.branch}" must look like <type>/<issue>-<short-description>, for example feat/12-add-report-export. Types: ${CHANGE_TYPES.join(", ")}.`,
		});
	}

	if (!TITLE_PATTERN.test(info.title)) {
		violations.push({
			rule: "title-format",
			message: `Title "${info.title}" must follow Conventional Commits: <type>(optional-scope): <summary>. Types: ${CHANGE_TYPES.join(", ")}.`,
		});
	} else if (info.title.length > MAX_TITLE_LENGTH) {
		violations.push({
			rule: "title-length",
			message: `Title is ${info.title.length} characters; keep it to ${MAX_TITLE_LENGTH} or fewer, since it becomes the squashed commit subject.`,
		});
	}

	if (branch && !closedIssues(info.body).includes(branch.issue)) {
		violations.push({
			rule: "linked-issue",
			message: `The description must contain "Closes #${branch.issue}" so the issue named in the branch is closed when this merges.`,
		});
	}

	return violations;
}

export function formatViolations(violations: readonly Violation[]): string {
	return violations.map((violation) => `- [${violation.rule}] ${violation.message}`).join("\n");
}

function requiredEnv(name: string): string {
	const value = process.env[name];
	if (value === undefined) throw new Error(`${name} is not set`);
	return value;
}

function main(): void {
	const violations = checkPullRequest({
		branch: requiredEnv("PR_BRANCH"),
		title: requiredEnv("PR_TITLE"),
		body: process.env.PR_BODY ?? "",
	});
	if (violations.length === 0) {
		console.log("Pull request follows the workflow.");
		return;
	}
	console.error(`Pull request does not follow the workflow:\n${formatViolations(violations)}`);
	process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
