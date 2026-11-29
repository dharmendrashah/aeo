import { describe, expect, it } from "vitest";
import { drainSettings, drainVerdict } from "./drain";

const base = { startedAt: 0, lastBusyAt: 0, idleMs: 30_000, maxMs: 600_000 };

describe("drainVerdict", () => {
	it("keeps going while work was seen recently", () => {
		expect(drainVerdict({ ...base, now: 20_000 })).toBe("continue");
		expect(drainVerdict({ ...base, now: 100_000, lastBusyAt: 90_000 })).toBe("continue");
	});

	it("stops after a quiet stretch", () => {
		expect(drainVerdict({ ...base, now: 30_000 })).toBe("idle");
		expect(drainVerdict({ ...base, now: 120_000, lastBusyAt: 60_000 })).toBe("idle");
	});

	it("stops at the runtime cap even when still busy", () => {
		expect(drainVerdict({ ...base, now: 600_000, lastBusyAt: 599_000 })).toBe("max-runtime");
	});
});

describe("drainSettings", () => {
	it("defaults and converts seconds", () => {
		expect(drainSettings({})).toEqual({ idleMs: 30_000, maxMs: 5_400_000 });
		expect(drainSettings({ WORKER_DRAIN_IDLE_SECONDS: "10", WORKER_DRAIN_MAX_SECONDS: "60" })).toEqual({
			idleMs: 10_000,
			maxMs: 60_000,
		});
	});

	it("ignores unusable values", () => {
		expect(drainSettings({ WORKER_DRAIN_IDLE_SECONDS: "abc", WORKER_DRAIN_MAX_SECONDS: "-5" })).toEqual({
			idleMs: 30_000,
			maxMs: 5_400_000,
		});
	});
});
