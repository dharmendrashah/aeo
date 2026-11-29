/**
 * Authentik sign-in (OIDC) for a multi-user deployment sharing one organization.
 *
 * Anyone who can authenticate against the Authentik application belongs to the
 * shared organization as a member. Members of AUTHENTIK_ADMIN_GROUP also get
 * the platform admin role. The sync runs in provisionUser on every login,
 * before the session cookie is set, so the cookie already carries the role.
 */

import type { CreateAuthOptions } from "@workspace/lib/auth/server";
import { ensureMembership, updateUserFlags } from "@workspace/lib/db/auth-sync";
import { ensureOrganization } from "@workspace/lib/db/provisioning";

export const AUTHENTIK_PROVIDER_ID = "authentik";
export const AUTHENTIK_DEFAULT_ADMIN_GROUP = "authentik Admins";

/** The org every Authentik user joins; the same one local mode creates. */
export const SHARED_ORG = { id: "default", name: "Default" } as const;

function issuerOf(): URL {
	const raw = process.env.AUTHENTIK_ISSUER;
	if (!raw) throw new Error("AUTHENTIK_ISSUER is required in authentik mode");
	return new URL(raw.endsWith("/") ? raw : `${raw}/`);
}

export function isAuthentikAdmin(groups: unknown, adminGroup = AUTHENTIK_DEFAULT_ADMIN_GROUP): boolean {
	return Array.isArray(groups) && groups.some((group) => group === adminGroup);
}

/** Idempotent; runs on every sign-in. */
export async function syncAuthentikUser(
	userId: string,
	groups: unknown,
): Promise<{ role: string; hasReportGeneratorAccess: boolean }> {
	const admin = isAuthentikAdmin(groups, process.env.AUTHENTIK_ADMIN_GROUP || AUTHENTIK_DEFAULT_ADMIN_GROUP);
	await ensureOrganization(SHARED_ORG);
	await ensureMembership(userId, SHARED_ORG.id, admin ? "admin" : "member");

	const flags = { role: admin ? "admin" : "user", hasReportGeneratorAccess: true };
	await updateUserFlags(userId, flags);
	return flags;
}

export function getAuthentikAuthOptions(): CreateAuthOptions {
	const issuer = issuerOf();
	const base = issuer.toString();
	const clientId = process.env.AUTHENTIK_CLIENT_ID!;
	const clientSecret = process.env.AUTHENTIK_CLIENT_SECRET!;
	// Authentik serves the OIDC endpoints under /application/o/, not the per-app issuer path.
	const oauthBase = `${issuer.origin}/application/o`;

	return {
		emailAndPasswordEnabled: false,
		disableSignUp: true,
		trustedOrigins: [issuer.origin],
		sso: {
			defaultSSO: [
				{
					providerId: AUTHENTIK_PROVIDER_ID,
					domain: issuer.hostname,
					oidcConfig: {
						clientId,
						clientSecret,
						issuer: base,
						discoveryEndpoint: `${base}.well-known/openid-configuration`,
						authorizationEndpoint: `${oauthBase}/authorize/`,
						tokenEndpoint: `${oauthBase}/token/`,
						userInfoEndpoint: `${oauthBase}/userinfo/`,
						jwksEndpoint: `${base}jwks/`,
						scopes: ["openid", "profile", "email"],
						tokenEndpointAuthentication: "client_secret_post",
						pkce: true,
						mapping: {
							email: "email",
							name: "name",
							emailVerified: "email_verified",
							extraFields: { groups: "groups" },
						},
					},
				},
			],
			provisionUserOnEveryLogin: true,
			provisionUser: async ({ user, userInfo }: { user: { id: string }; userInfo: Record<string, any> }) => {
				const flags = await syncAuthentikUser(user.id, userInfo.groups);
				Object.assign(user, flags);
			},
		},
	};
}
