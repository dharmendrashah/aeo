/** Shared by every mode: sign-out must send the browser to an absolute address on the public site. */
import { expect, test } from "../../test";

test.describe("Sign out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("the logout route redirects to the site root, directly or through the identity provider", async ({ request }) => {
    const response = await request.get("/auth/logout", { maxRedirects: 0, failOnStatusCode: false });
    expect(response.status()).toBe(302);

    const location = response.headers().location ?? "";
    const destination = new URL(location);
    const returnedTo = destination.searchParams.get("returnTo") ?? destination.searchParams.get("post_logout_redirect_uri");
    expect(new URL(returnedTo ?? location).pathname).toBe("/");
  });
});
