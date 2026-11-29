import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sync = vi.hoisted(() => ({
	ensureMembership: vi.fn(),
	updateUserFlags: vi.fn(),
	ensureOrganization: vi.fn(),
}));

vi.mock("@workspace/lib/db/auth-sync", () => ({
	ensureMembership: sync.ensureMembership,
	updateUserFlags: sync.updateUserFlags,
}));
vi.mock("@workspace/lib/db/provisioning", () => ({ ensureOrganization: sync.ensureOrganization }));

import { getAuthentikAuthOptions, isAuthentikAdmin, SHARED_ORG, syncAuthentikUser } from "./authentik";

beforeEach(() => {
	vi.stubEnv("AUTHENTIK_ISSUER", "https://auth.example.com/application/o/aeo/");
	vi.stubEnv("AUTHENTIK_CLIENT_ID", "aeo");
	vi.stubEnv("AUTHENTIK_CLIENT_SECRET", "secret");
	vi.stubEnv("AUTHENTIK_ADMIN_GROUP", "");
	for (const fn of Object.values(sync)) fn.mockReset();
});

afterEach(() => {
	vi.unstubAllEnvs();
});

describe("isAuthentikAdmin", () => {
	it("matches the admin group by exact name", () => {
		expect(isAuthentikAdmin(["staff", "authentik Admins"])).toBe(true);
		expect(isAuthentikAdmin(["authentik Admins2"])).toBe(false);
		expect(isAuthentikAdmin(["x"], "x")).toBe(true);
	});

	it("is false when there is no group claim", () => {
		expect(isAuthentikAdmin(undefined)).toBe(false);
		expect(isAuthentikAdmin("authentik Admins")).toBe(false);
	});
});

describe("syncAuthentikUser", () => {
	it("puts a regular user in the shared org as a member", async () => {
		const flags = await syncAuthentikUser("u1", ["other"]);

		expect(sync.ensureOrganization).toHaveBeenCalledWith(SHARED_ORG);
		expect(sync.ensureMembership).toHaveBeenCalledWith("u1", SHARED_ORG.id, "member");
		expect(flags).toEqual({ role: "user", hasReportGeneratorAccess: true });
		expect(sync.updateUserFlags).toHaveBeenCalledWith("u1", flags);
	});

	it("makes members of the admin group platform admins", async () => {
		const flags = await syncAuthentikUser("u2", ["authentik Admins"]);

		expect(sync.ensureMembership).toHaveBeenCalledWith("u2", SHARED_ORG.id, "admin");
		expect(flags.role).toBe("admin");
	});

	it("honours AUTHENTIK_ADMIN_GROUP", async () => {
		vi.stubEnv("AUTHENTIK_ADMIN_GROUP", "aeo-admins");

		expect((await syncAuthentikUser("u3", ["authentik Admins"])).role).toBe("user");
		expect((await syncAuthentikUser("u3", ["aeo-admins"])).role).toBe("admin");
	});
});

describe("getAuthentikAuthOptions", () => {
	it("disables email sign-in and registers an authentik OIDC provider", () => {
		const options = getAuthentikAuthOptions();
		const provider = options.sso?.defaultSSO?.[0];

		expect(options.emailAndPasswordEnabled).toBe(false);
		expect(options.disableSignUp).toBe(true);
		expect(options.trustedOrigins).toEqual(["https://auth.example.com"]);
		expect(options.sso?.provisionUserOnEveryLogin).toBe(true);
		expect(provider?.providerId).toBe("authentik");
		expect(provider?.oidcConfig).toMatchObject({
			clientId: "aeo",
			issuer: "https://auth.example.com/application/o/aeo/",
			authorizationEndpoint: "https://auth.example.com/application/o/authorize/",
			tokenEndpoint: "https://auth.example.com/application/o/token/",
			userInfoEndpoint: "https://auth.example.com/application/o/userinfo/",
			jwksEndpoint: "https://auth.example.com/application/o/aeo/jwks/",
			tokenEndpointAuthentication: "client_secret_post",
			pkce: true,
		});
	});

	it("accepts an issuer without a trailing slash", () => {
		vi.stubEnv("AUTHENTIK_ISSUER", "https://auth.example.com/application/o/aeo");
		const provider = getAuthentikAuthOptions().sso?.defaultSSO?.[0];

		expect(provider?.oidcConfig?.issuer).toBe("https://auth.example.com/application/o/aeo/");
	});

	it("syncs the user and applies the flags to the session user at sign-in", async () => {
		const options = getAuthentikAuthOptions();
		const user: Record<string, unknown> = { id: "u9" };

		await options.sso?.provisionUser?.({ user, userInfo: { groups: ["authentik Admins"] } } as never);

		expect(user).toMatchObject({ id: "u9", role: "admin", hasReportGeneratorAccess: true });
	});

	it("fails fast when the issuer is missing", () => {
		vi.stubEnv("AUTHENTIK_ISSUER", "");
		expect(() => getAuthentikAuthOptions()).toThrow(/AUTHENTIK_ISSUER/);
	});
});
