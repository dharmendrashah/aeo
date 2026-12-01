export interface ProxyEnv {
	readonly ORIGIN_HOST: string;
}

export type FetchLike = (input: URL, init: RequestInit & { duplex?: "half" }) => Promise<Response>;

const BODYLESS_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD"]);

export function rewriteLocation(location: string | null, originHost: string, publicHost: string): string | null {
	const prefix = `https://${originHost}`;
	if (location === null || !location.startsWith(prefix)) return location;
	return `https://${publicHost}${location.slice(prefix.length)}`;
}

export function buildForwardHeaders(incoming: Headers, publicHost: string): Headers {
	const headers = new Headers(incoming);
	headers.delete("host");
	headers.set("x-forwarded-host", publicHost);
	headers.set("x-forwarded-proto", "https");
	return headers;
}

export async function proxyRequest(
	request: Request,
	options: { readonly origin: string; readonly fetchImpl?: FetchLike },
): Promise<Response> {
	const incoming = new URL(request.url);
	const target = new URL(`${incoming.pathname}${incoming.search}`, `https://${options.origin}`);
	const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));

	let upstream: Response;
	try {
		upstream = await fetchImpl(target, {
			method: request.method,
			headers: buildForwardHeaders(request.headers, incoming.host),
			redirect: "manual",
			...(BODYLESS_METHODS.has(request.method) ? {} : { body: request.body, duplex: "half" as const }),
		});
	} catch {
		return new Response("The app is not reachable right now.", { status: 502 });
	}

	const response = new Response(upstream.body, upstream);
	const location = rewriteLocation(response.headers.get("location"), options.origin, incoming.host);
	if (location !== null) response.headers.set("location", location);
	return response;
}

export default {
	fetch: (request: Request, env: ProxyEnv): Promise<Response> => proxyRequest(request, { origin: env.ORIGIN_HOST }),
};
