/**
 * /auth/logout - identity provider sign-out (whitelabel and authentik).
 *
 * The client calls authClient.signOut() first to clear the better-auth session,
 * then redirects here so we can also clear the provider's session.
 */
import { createFileRoute } from "@tanstack/react-router";
import { logoutLocation } from "@/lib/logout-url";

export const Route = createFileRoute("/auth/logout")({
	server: {
		handlers: {
			GET: async ({ request }: { request: Request }) =>
				new Response(null, { status: 302, headers: { Location: logoutLocation(request.url, process.env) } }),
		},
	},
});
