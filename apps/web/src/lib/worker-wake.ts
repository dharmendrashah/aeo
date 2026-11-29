/**
 * Starts the Cloud Run Job that runs the worker when something a person is waiting
 * on has been queued. Without WORKER_JOB_NAME (an always-on worker, local dev) it
 * does nothing. The recurring tick covers every other case, so a failed wake only
 * delays work until then.
 */

const WAKE_DEBOUNCE_MS = 15_000;
const METADATA_TOKEN_URL = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";

let lastWakeAt = 0;

export function wakeDebounced(now: number, last: number): boolean {
	return now - last >= WAKE_DEBOUNCE_MS;
}

async function accessToken(): Promise<string> {
	const res = await fetch(METADATA_TOKEN_URL, { headers: { "Metadata-Flavor": "Google" } });
	if (!res.ok) throw new Error(`metadata token request failed (${res.status})`);
	return ((await res.json()) as { access_token: string }).access_token;
}

async function runJob(jobName: string): Promise<void> {
	const res = await fetch(`https://run.googleapis.com/v2/${jobName}:run`, {
		method: "POST",
		headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
		body: "{}",
	});
	if (!res.ok) throw new Error(`run job failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
}

/** Fire and forget; never throws. */
export function wakeWorker(): void {
	const jobName = process.env.WORKER_JOB_NAME?.trim();
	if (!jobName) return;
	const now = Date.now();
	if (!wakeDebounced(now, lastWakeAt)) return;
	lastWakeAt = now;
	runJob(jobName).catch((error) => console.error("[worker-wake]", error));
}
