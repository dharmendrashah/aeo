import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	send: vi.fn(),
	brandJobs: vi.fn(),
	wakeWorker: vi.fn(),
	findBrand: vi.fn(),
	rows: vi.fn(),
}));

vi.mock("@/lib/boss-client", () => ({ getBoss: async () => ({ send: mocks.send }) }));
vi.mock("@/lib/brand-jobs", () => ({
	IN_FLIGHT_STATES: new Set(["created", "active", "retry"]),
	brandJobs: mocks.brandJobs,
	readBrandJob: vi.fn(),
	cancelLatestBrandJob: vi.fn(),
}));
vi.mock("@/lib/worker-wake", () => ({ wakeWorker: mocks.wakeWorker }));
vi.mock("@workspace/lib/db/db", () => ({
	db: {
		query: { brands: { findFirst: mocks.findBrand } },
		select: () => ({ from: () => ({ where: mocks.rows }) }),
	},
}));

import { enqueuePromptSuggestions } from "./suggest-prompts-job";

const input = { brandId: "brand-1", exclude: ["Best Running Shoes"] };
const hoursAgo = (hours: number): Date => new Date(Date.now() - hours * 3_600_000);
const job = (state: string, createdOn: Date) => ({ state, createdOn });

beforeEach(() => {
	for (const fn of Object.values(mocks)) fn.mockReset();
	mocks.findBrand.mockResolvedValue({ website: "nike.com", name: "Nike" });
	mocks.rows
		.mockResolvedValueOnce([{ value: "best trainers", tags: ["shoes"] }])
		.mockResolvedValueOnce([{ name: "Adidas" }]);
});

describe("enqueuePromptSuggestions", () => {
	it("queues a run with the brand's context, wakes the worker and reports the runs left today", async () => {
		mocks.brandJobs.mockResolvedValue([job("completed", hoursAgo(2))]);

		const result = await enqueuePromptSuggestions(input);

		expect(result).toEqual({ remaining: 3 });
		expect(mocks.wakeWorker).toHaveBeenCalledTimes(1);
		expect(mocks.send).toHaveBeenCalledWith(
			"suggest-prompts",
			expect.objectContaining({
				brandId: "brand-1",
				website: "nike.com",
				brandName: "Nike",
				competitors: ["Adidas"],
				existingTags: ["shoes"],
				existingPrompts: expect.arrayContaining(["best trainers", "Best Running Shoes"]),
			}),
		);
	});

	it("does not start a second run while one is in flight", async () => {
		mocks.brandJobs.mockResolvedValue([job("active", hoursAgo(0.1)), job("completed", hoursAgo(3))]);

		const result = await enqueuePromptSuggestions(input);

		expect(result).toEqual({ remaining: 3 });
		expect(mocks.send).not.toHaveBeenCalled();
		expect(mocks.wakeWorker).not.toHaveBeenCalled();
	});

	it("refuses once the daily allowance is used and says when it resets", async () => {
		mocks.brandJobs.mockResolvedValue(Array.from({ length: 5 }, (_, i) => job("completed", hoursAgo(i + 1))));

		await expect(enqueuePromptSuggestions(input)).rejects.toThrow(/used all 5 prompt suggestion runs.*Try again in/);
		expect(mocks.send).not.toHaveBeenCalled();
	});

	it("does not count failed runs against the allowance", async () => {
		mocks.brandJobs.mockResolvedValue(Array.from({ length: 5 }, (_, i) => job("failed", hoursAgo(i + 1))));

		await expect(enqueuePromptSuggestions(input)).resolves.toEqual({ remaining: 4 });
	});

	it("fails clearly for an unknown brand", async () => {
		mocks.brandJobs.mockResolvedValue([]);
		mocks.findBrand.mockResolvedValue(undefined);

		await expect(enqueuePromptSuggestions(input)).rejects.toThrow("Brand not found");
	});
});
