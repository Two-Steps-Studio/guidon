import { NextRequest, NextResponse } from "next/server";
import { getProjectAccess, canManageProject } from "@/lib/data/project-access";
import { createGithubOAuthState } from "@/lib/github/oauth-state";
import { appOrigin } from "@/lib/site-url";
import { tr } from "@/lib/i18n/server-errors";

/**
 * Starts the "connect a GitHub repo to this project" flow. Distinct from
 * Guidon's login OAuth (src/app/auth/*): this identifies an already-signed-in
 * Guidon user's GitHub account via the GitHub App's user-to-server OAuth
 * flow, and the resulting token is stored against the project, not used to
 * sign anyone in.
 *
 * No `scope` param: GitHub Apps declare permissions (Contents, Pull
 * requests) on the app itself, not per-authorization like classic OAuth
 * Apps. Which repos are actually reachable depends on where an org owner
 * installed the app - see /api/github/setup for the install flow.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const origin = appOrigin(request);
  const projectId = searchParams.get("projectId");

  if (!projectId) {
    return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
  }

  // Checked together, not just clientId - the secret is only needed later,
  // at the token exchange in /api/github/callback, so checking clientId
  // alone would send the user all the way through GitHub's consent screen
  // before failing with the same "not configured" message they could have
  // gotten immediately here.
  const clientId = process.env.GITHUB_APP_CLIENT_ID;
  const clientSecret = process.env.GITHUB_APP_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return NextResponse.redirect(
      `${origin}/projects/${projectId}/files?githubError=${encodeURIComponent(
        await tr("Connecting GitHub isn't turned on here yet. If you run this Guidon server, add the GitHub App keys to its settings.")
      )}`
    );
  }

  const access = await getProjectAccess(projectId);
  if (!access || !canManageProject(access.role)) {
    return NextResponse.redirect(
      `${origin}/projects/${projectId}/files?githubError=${encodeURIComponent(
        "You do not have permission to connect a GitHub repository."
      )}`
    );
  }

  const state = createGithubOAuthState(projectId);
  const authorizeUrl = new URL("https://github.com/login/oauth/authorize");
  authorizeUrl.searchParams.set("client_id", clientId);
  authorizeUrl.searchParams.set("redirect_uri", `${origin}/api/github/callback`);
  authorizeUrl.searchParams.set("state", state);

  return NextResponse.redirect(authorizeUrl.toString());
}
