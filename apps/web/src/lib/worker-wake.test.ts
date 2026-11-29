import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { wakeDebounced } from "./worker-wake";

describe("wakeDebounced", () => {
	it("allows a wake only after the quiet period", () => {
		expect(wakeDebounced(10_000, 0)).toBe(false);
		expect(wakeDebounced(15_000, 0)).toBe(true);
	});
});

describe("wakeWorker", () => {
	const fetchMock = vi.fn();

	beforeEach(() => {
		vi.resetModules();
		fetchMock.mockReset();
		vi.stubGlobal("fetch", fetchMock);
	});

	afterEach(() => {
		vi.unstubAllEnvs();
		vi.unstubAllGlobals();
	});

	it("does nothing without a job name", async () => {
		vi.stubEnv("WORKER_JOB_NAME", "");
		const { wakeWorker: wake } = await import("./worker-wake");
		wake();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("runs the job with a metadata-server token, once per quiet period", async () => {
		vi.stubEnv("WORKER_JOB_NAME", "projects/p/locations/r/jobs/elmo-worker");
		fetchMock.mockResolvedValueOnce(Response.json({ access_token: "tok" })).mockResolvedValueOnce(Response.json({}));
		const { wakeWorker: wake } = await import("./worker-wake");

		wake();
		wake();
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

		expect(fetchMock.mock.calls[1][0]).toBe(
			"https://run.googleapis.com/v2/projects/p/locations/r/jobs/elmo-worker:run",
		);
		expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("Bearer tok");
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it("swallows a failed wake", async () => {
		vi.stubEnv("WORKER_JOB_NAME", "projects/p/locations/r/jobs/elmo-worker");
		fetchMock.mockRejectedValue(new Error("offline"));
		const spy = vi.spyOn(console, "error").mockImplementation(() => {});
		const { wakeWorker: wake } = await import("./worker-wake");

		expect(() => wake()).not.toThrow();
		await vi.waitFor(() => expect(spy).toHaveBeenCalled());
	});
});
