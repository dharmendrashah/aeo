import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildForwardHeaders, type FetchLike, proxyRequest, rewriteLocation } from "./worker.ts";

const ORIGIN = "app-abc.a.run.app";

interface Call {
	readonly url: string;
	readonly init: Parameters<FetchLike>[1];
}

function recorder(response: Response): { calls: Call[]; fetchImpl: FetchLike } {
	const calls: Call[] = [];
	return {
		calls,
		fetchImpl: async (input, init) => {
			calls.push({ url: input.toString(), init });
			return response;
		},
	};
}

describe("rewriteLocation", () => {
	it("points redirects at the origin back to the public host", () => {
		assert.equal(
			rewriteLocation(`https://${ORIGIN}/app?x=1`, ORIGIN, "aeo.example.com"),
			"https://aeo.example.com/app?x=1",
		);
	});

	it("leaves redirects elsewhere, and missing ones, alone", () => {
		assert.equal(
			rewriteLocation("https://auth.example.com/flow", ORIGIN, "aeo.example.com"),
			"https://auth.example.com/flow",
		);
		assert.equal(rewriteLocation(null, ORIGIN, "aeo.example.com"), null);
	});
});

describe("buildForwardHeaders", () => {
	it("drops the public Host and says which host and scheme the visitor used", () => {
		const headers = buildForwardHeaders(new Headers({ host: "aeo.example.com", cookie: "a=1" }), "aeo.example.com");
		assert.equal(headers.get("host"), null);
		assert.equal(headers.get("x-forwarded-host"), "aeo.example.com");
		assert.equal(headers.get("x-forwarded-proto"), "https");
		assert.equal(headers.get("cookie"), "a=1");
	});
});

describe("proxyRequest", () => {
	it("forwards the path and query to the origin and returns its response", async () => {
		const { calls, fetchImpl } = recorder(new Response("hello", { status: 200 }));
		const response = await proxyRequest(new Request("https://aeo.example.com/auth/login?next=%2Fapp"), {
			origin: ORIGIN,
			fetchImpl,
		});

		assert.equal(calls[0]?.url, `https://${ORIGIN}/auth/login?next=%2Fapp`);
		assert.equal(calls[0]?.init.method, "GET");
		assert.equal(calls[0]?.init.redirect, "manual");
		assert.equal(await response.text(), "hello");
	});

	it("passes a request body through for writes but never for reads", async () => {
		const write = recorder(new Response(null, { status: 204 }));
		await proxyRequest(new Request("https://aeo.example.com/api/x", { method: "POST", body: "{}" }), {
			origin: ORIGIN,
			fetchImpl: write.fetchImpl,
		});
		assert.equal(write.calls[0]?.init.duplex, "half");
		assert.ok(write.calls[0]?.init.body);

		const read = recorder(new Response(null, { status: 204 }));
		await proxyRequest(new Request("https://aeo.example.com/"), { origin: ORIGIN, fetchImpl: read.fetchImpl });
		assert.equal(read.calls[0]?.init.body, undefined);
	});

	it("keeps redirects on the public host and preserves status and cookies", async () => {
		const upstream = new Response(null, {
			status: 302,
			headers: { location: `https://${ORIGIN}/app`, "set-cookie": "s=1; Path=/" },
		});
		const { fetchImpl } = recorder(upstream);
		const response = await proxyRequest(new Request("https://aeo.example.com/auth/logout"), {
			origin: ORIGIN,
			fetchImpl,
		});

		assert.equal(response.status, 302);
		assert.equal(response.headers.get("location"), "https://aeo.example.com/app");
		assert.equal(response.headers.get("set-cookie"), "s=1; Path=/");
	});

	it("answers 502 when the origin is unreachable", async () => {
		const fetchImpl: FetchLike = async () => {
			throw new Error("down");
		};
		const response = await proxyRequest(new Request("https://aeo.example.com/"), { origin: ORIGIN, fetchImpl });
		assert.equal(response.status, 502);
		assert.match(await response.text(), /not reachable/);
	});
});
