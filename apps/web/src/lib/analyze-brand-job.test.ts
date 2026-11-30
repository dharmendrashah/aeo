import { beforeEach, describe, expect, it, vi } from "vitest";

const queue = vi.hoisted(() => ({
	send: vi.fn(),
	latestBrandJob: vi.fn(),
	wakeWorker: vi.fn(),
}));

vi.mock("@/lib/boss-client", () => ({ getBoss: async () => ({ send: queue.send }) }));
vi.mock("@/lib/brand-jobs", () => ({
	IN_FLIGHT_STATES: new Set(["created", "active", "retry"]),
	latestBrandJob: queue.latestBrandJob,
	readBrandJob: vi.fn(),
	cancelLatestBrandJob: vi.fn(),
}));
vi.mock("@/lib/worker-wake", () => ({ wakeWorker: queue.wakeWorker }));

import { enqueueAnalyzeBrand } from "./analyze-brand-job";

const input = { brandId: "brand-1", website: "https://nike.com/golf", brandName: "Nike" };

beforeEach(() => {
	for (const fn of Object.values(queue)) fn.mockReset();
});

describe("enqueueAnalyzeBrand", () => {
	it("queues the analysis and wakes the worker when none is running", async () => {
		queue.latestBrandJob.mockResolvedValue(undefined);

		await enqueueAnalyzeBrand(input);

		expect(queue.send).toHaveBeenCalledWith("analyze-brand", input);
		expect(queue.wakeWorker).toHaveBeenCalledTimes(1);
	});

	it("reuses an analysis already running for the same page", async () => {
		queue.latestBrandJob.mockResolvedValue({ state: "active", data: { website: "https://nike.com/golf" } });

		await enqueueAnalyzeBrand(input);

		expect(queue.send).not.toHaveBeenCalled();
		expect(queue.wakeWorker).not.toHaveBeenCalled();
	});

	it("starts a new analysis for a different page of the same site", async () => {
		queue.latestBrandJob.mockResolvedValue({ state: "active", data: { website: "https://nike.com/running" } });

		await enqueueAnalyzeBrand(input);

		expect(queue.send).toHaveBeenCalledTimes(1);
	});

	it("allows trying again once the previous run has finished", async () => {
		queue.latestBrandJob.mockResolvedValue({ state: "failed", data: { website: "https://nike.com/golf" } });

		await enqueueAnalyzeBrand(input);

		expect(queue.send).toHaveBeenCalledTimes(1);
		expect(queue.wakeWorker).toHaveBeenCalledTimes(1);
	});
});
