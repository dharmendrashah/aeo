export interface LogoutEnv {
	readonly DEPLOYMENT_MODE?: string | undefined;
	readonly APP_URL?: string | undefined;
	readonly AUTH0_DOMAIN?: string | undefined;
	readonly AUTH0_CLIENT_ID?: string | undefined;
	readonly AUTHENTIK_ISSUER?: string | undefined;
}

/** Behind a proxy the request URL names the container, so the configured public URL wins. */
export function publicBaseUrl(requestUrl: string, appUrl: string | undefined): string {
	return new URL("/", appUrl !== undefined && appUrl !== "" ? appUrl : requestUrl).toString();
}

export function logoutLocation(requestUrl: string, env: LogoutEnv): string {
	const baseUrl = publicBaseUrl(requestUrl, env.APP_URL);

	if (env.DEPLOYMENT_MODE === "whitelabel" && env.AUTH0_DOMAIN && env.AUTH0_CLIENT_ID) {
		const auth0 = new URL(`https://${env.AUTH0_DOMAIN}/v2/logout`);
		auth0.searchParams.set("client_id", env.AUTH0_CLIENT_ID);
		auth0.searchParams.set("returnTo", baseUrl);
		return auth0.toString();
	}

	if (env.DEPLOYMENT_MODE === "authentik" && env.AUTHENTIK_ISSUER) {
		const issuer = env.AUTHENTIK_ISSUER.endsWith("/") ? env.AUTHENTIK_ISSUER : `${env.AUTHENTIK_ISSUER}/`;
		const endSession = new URL("end-session/", issuer);
		endSession.searchParams.set("post_logout_redirect_uri", baseUrl);
		return endSession.toString();
	}

	return baseUrl;
}
