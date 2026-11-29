/**
 * /auth/logout - Auth0 logout redirect (whitelabel only).
 *
 * The client calls authClient.signOut() first to clear the better-auth session,
 * then redirects here so we can also clear the Auth0 session.
 */
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/auth/logout")({
	server: {
		handlers: {
			GET: async ({ request }: { request: Request }) => {
				const baseUrl = new URL("/", request.url).toString();

				if (process.env.DEPLOYMENT_MODE === "whitelabel" && process.env.AUTH0_DOMAIN) {
					const auth0LogoutUrl = new URL(`https://${process.env.AUTH0_DOMAIN}/v2/logout`);
					auth0LogoutUrl.searchParams.set("client_id", process.env.AUTH0_CLIENT_ID!);
					auth0LogoutUrl.searchParams.set("returnTo", baseUrl);
					return new Response(null, {
						status: 302,
						headers: { Location: auth0LogoutUrl.toString() },
					});
				}

				if (process.env.DEPLOYMENT_MODE === "authentik" && process.env.AUTHENTIK_ISSUER) {
					const issuer = process.env.AUTHENTIK_ISSUER;
					const endSession = new URL("end-session/", issuer.endsWith("/") ? issuer : `${issuer}/`);
					endSession.searchParams.set("post_logout_redirect_uri", baseUrl);
					return new Response(null, {
						status: 302,
						headers: { Location: endSession.toString() },
					});
				}

				return new Response(null, {
					status: 302,
					headers: { Location: baseUrl },
				});
			},
		},
	},
});
