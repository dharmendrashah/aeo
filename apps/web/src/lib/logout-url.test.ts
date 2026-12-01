import { describe, expect, it } from "vitest";
import { logoutLocation, publicBaseUrl } from "./logout-url";

const containerUrl = "http://service-abc.internal:3000/auth/logout";

describe("publicBaseUrl", () => {
	it("uses the configured public URL, not the container's", () => {
		expect(publicBaseUrl(containerUrl, "https://app.example.com")).toBe("https://app.example.com/");
		expect(publicBaseUrl(containerUrl, "https://app.example.com/some/path?x=1")).toBe("https://app.example.com/");
	});

	it("falls back to the request's own origin when nothing is configured", () => {
		expect(publicBaseUrl("https://dev.example.com/auth/logout?a=1", undefined)).toBe("https://dev.example.com/");
		expect(publicBaseUrl("https://dev.example.com/auth/logout", "")).toBe("https://dev.example.com/");
	});
});

describe("logoutLocation", () => {
	it("returns to the public site root when there is no identity provider to sign out of", () => {
		expect(logoutLocation(containerUrl, { DEPLOYMENT_MODE: "local", APP_URL: "https://app.example.com" })).toBe(
			"https://app.example.com/",
		);
	});

	it("ends the Authentik session and comes back to the public URL", () => {
		const location = new URL(
			logoutLocation(containerUrl, {
				DEPLOYMENT_MODE: "authentik",
				APP_URL: "https://app.example.com",
				AUTHENTIK_ISSUER: "https://auth.example.com/application/o/aeo",
			}),
		);

		expect(location.origin + location.pathname).toBe("https://auth.example.com/application/o/aeo/end-session/");
		expect(location.searchParams.get("post_logout_redirect_uri")).toBe("https://app.example.com/");
	});

	it("accepts an Authentik issuer that already ends in a slash", () => {
		const location = logoutLocation(containerUrl, {
			DEPLOYMENT_MODE: "authentik",
			APP_URL: "https://app.example.com",
			AUTHENTIK_ISSUER: "https://auth.example.com/application/o/aeo/",
		});
		expect(location).toContain("/application/o/aeo/end-session/");
	});

	it("signs out of Auth0 for whitelabel and comes back to the public URL", () => {
		const location = new URL(
			logoutLocation(containerUrl, {
				DEPLOYMENT_MODE: "whitelabel",
				APP_URL: "https://app.example.com",
				AUTH0_DOMAIN: "tenant.example.auth0.com",
				AUTH0_CLIENT_ID: "client-1",
			}),
		);

		expect(location.href.startsWith("https://tenant.example.auth0.com/v2/logout")).toBe(true);
		expect(location.searchParams.get("client_id")).toBe("client-1");
		expect(location.searchParams.get("returnTo")).toBe("https://app.example.com/");
	});

	it("does not redirect to a provider whose settings are missing", () => {
		expect(logoutLocation(containerUrl, { DEPLOYMENT_MODE: "authentik", APP_URL: "https://app.example.com" })).toBe(
			"https://app.example.com/",
		);
		expect(logoutLocation(containerUrl, { DEPLOYMENT_MODE: "whitelabel", AUTH0_DOMAIN: "t.example.com" })).toBe(
			"http://service-abc.internal:3000/",
		);
	});
});
