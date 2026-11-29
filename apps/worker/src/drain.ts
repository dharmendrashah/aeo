/**
 * Drain mode (WORKER_MODE=drain): for a scheduler-started worker, such as a Cloud
 * Run Job, instead of a process that stays up. It does the same work as the
 * always-on worker, then exits once the queue has nothing runnable left.
 *
 * Cron schedules only fire while a pg-boss instance is running, so a drain run
 * queues the recurring jobs itself, once per run, collapsed by a singleton key.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { pool } from "@workspace/lib/db/db";
import { REFRESH_ROLLUPS_QUEUE } from "@workspace/lib/rollups/constants";
import type { PgBoss } from "pg-boss";
import { REQUEST_REPROCESSES_QUEUE } from "./jobs/reprocess";

export const DRAIN_MODE = process.env.WORKER_MODE === "drain";

const POLL_MS = 5_000;
const DEFAULT_IDLE_SECONDS = 30;
const DEFAULT_MAX_SECONDS = 90 * 60;
const LOCK_KEY = "elmo-worker-drain";

/** Queues the always-on worker would trigger by cron. */
const RECURRING_QUEUES: { name: string; data: object }[] = [
	{ name: "schedule-maintenance", data: { source: "scheduled" } },
	{ name: REQUEST_REPROCESSES_QUEUE, data: {} },
	{ name: REFRESH_ROLLUPS_QUEUE, data: { source: "scheduled" } },
];

export function drainSettings(env: Record<string, string | undefined> = process.env) {
	const positive = (raw: string | undefined, fallback: number) => {
		const value = Number(raw);
		return Number.isFinite(value) && value > 0 ? value : fallback;
	};
	return {
		idleMs: positive(env.WORKER_DRAIN_IDLE_SECONDS, DEFAULT_IDLE_SECONDS) * 1000,
		maxMs: positive(env.WORKER_DRAIN_MAX_SECONDS, DEFAULT_MAX_SECONDS) * 1000,
	};
}

export function drainVerdict(input: {
	now: number;
	startedAt: number;
	lastBusyAt: number;
	idleMs: number;
	maxMs: number;
}): "continue" | "idle" | "max-runtime" {
	if (input.now - input.startedAt >= input.maxMs) return "max-runtime";
	if (input.now - input.lastBusyAt >= input.idleMs) return "idle";
	return "continue";
}

/**
 * One drain run at a time. The lock lives on a connection that stays open until
 * the process exits, so a crashed run frees it. A second run is a no-op: the
 * first keeps polling until the queue is empty.
 */
export async function acquireDrainLock(): Promise<boolean> {
	const client = await pool.connect();
	const { rows } = await client.query("select pg_try_advisory_lock(hashtext($1)) as locked", [LOCK_KEY]);
	if (rows[0]?.locked === true) return true;
	client.release();
	return false;
}

export async function queueRecurringJobs(boss: PgBoss): Promise<void> {
	for (const { name, data } of RECURRING_QUEUES) {
		await boss.send(name, data, { singletonKey: name, singletonSeconds: 120 });
	}
}

/** Jobs a worker could start now, or is running. A job scheduled for later does not count. */
export async function runnableJobCount(): Promise<number> {
	const { rows } = await pool.query(
		"select count(*)::int as n from pgboss.job where state in ('created', 'retry', 'active') and start_after <= now()",
	);
	return rows[0]?.n ?? 0;
}

export async function waitUntilDrained(): Promise<"idle" | "max-runtime"> {
	const { idleMs, maxMs } = drainSettings();
	const startedAt = Date.now();
	let lastBusyAt = startedAt;
	for (;;) {
		await sleep(POLL_MS);
		const now = Date.now();
		if ((await runnableJobCount()) > 0) lastBusyAt = now;
		const verdict = drainVerdict({ now, startedAt, lastBusyAt, idleMs, maxMs });
		if (verdict !== "continue") return verdict;
	}
}
