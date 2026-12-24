import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";

/**
 * An agent asks to create a project for a person who has nothing yet: nothing
 * exists until they approve it in the morning review, a rejection creates
 * nothing, and a teammate's session can't decide it.
 */
export async function setupRequestCoverage({ page, context, origin, fixture, client, browserName }) {
  const email = `setup-${browserName}@guidon.example.test`, name = `Asked for ${browserName}`;
  const user = (await client.query(
    "INSERT INTO auth.users(email,encrypted_password,email_confirmed_at,raw_user_meta_data) SELECT $1,encrypted_password,now(),'{}' FROM auth.users WHERE id=$2 RETURNING id",
    [email, fixture.users[0].id]
  )).rows[0];
  const token = `guidon_${randomBytes(24).toString("hex")}`;
  await client.query("INSERT INTO public.api_keys(user_id,name,key_prefix,key_hash,scopes) VALUES($1,'Setup agent',$2,$3,ARRAY['tasks:read','tasks:write'])", [user.id, token.slice(0, 14), createHash("sha256").update(token).digest("hex")]);
  const api = async (data) => {
    const url = `${origin}/api/v1/setup-requests`, headers = { authorization: `Bearer ${token}` };
    const response = data ? await context.request.post(url, { headers, data }) : await context.request.get(url, { headers });
    return { status: response.status(), body: await response.json() };
  };
  const projects = async () => (await client.query("SELECT organization_id,disabled_modules FROM public.projects WHERE created_by=$1", [user.id])).rows;
  const login = async (address) => {
    await context.clearCookies(); await page.goto(`${origin}/auth/login`); await page.waitForLoadState("networkidle");
    await page.locator("#email").fill(address); await page.locator("#password").fill(fixture.password);
    await page.locator('button[type="submit"]').click(); await page.waitForURL((url) => !url.pathname.startsWith("/auth/"));
  };
  try {
    assert.equal((await api({ action: "create_project", name })).status, 400, "Without an organization the agent is told to name one");
    assert.equal((await api({ action: "update_project", project_id: fixture.users[0].projectId, name: "Taken over" })).status, 404, "Someone else's project can't be asked about");
    const ask = { action: "create_project", name, template: "personal", new_organization: `Home ${browserName}` };
    const first = await api(ask), again = await api(ask);
    assert.equal(first.status, 201); assert.equal(again.body.created, false); assert.equal(again.body.request.id, first.body.request.id);
    assert.equal((await api({ action: "create_organization", name: `Unwanted ${browserName}` })).status, 201);
    assert.equal((await projects()).length, 0, "Asking creates nothing");

    await login(fixture.users[0].email); await page.goto(`${origin}/today`); await page.getByRole("heading", { level: 1 }).waitFor();
    assert.equal(await page.getByText(name).count(), 0, "Nobody else sees the request");

    await login(email); await page.goto(`${origin}/today`);
    await page.getByRole("heading", { name, exact: true }).waitFor();
    await page.getByText("Personal life", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await page.getByRole("heading", { name: `Unwanted ${browserName}`, exact: true }).waitFor();
    await page.getByRole("button", { name: "Reject", exact: true }).click();
    await page.getByRole("button", { name: "Done, let's go", exact: true }).waitFor();

    assert.equal((await client.query("SELECT 1 FROM public.notifications WHERE user_id=$1 AND read_at IS NULL", [user.id])).rowCount, 0, "Answered requests leave no unread notification");
    const made = await projects();
    assert.equal(made.length, 1); assert.ok(made[0].disabled_modules.includes("roadmap"));
    assert.equal((await client.query("SELECT 1 FROM public.organizations WHERE name=$1", [`Unwanted ${browserName}`])).rowCount, 0, "A rejection creates nothing");
    const { requests } = (await api()).body;
    assert.deepEqual(requests.map((request) => request.status), ["rejected", "approved"]);
    assert.equal(requests[1].result.organization_id, made[0].organization_id, "The agent learns the new ids");
  } finally {
    await page.goto(origin); await page.waitForLoadState("networkidle"); await context.clearCookies();
    await client.query("DELETE FROM public.organizations WHERE created_by=$1", [user.id]);
    await client.query("DELETE FROM auth.users WHERE id=$1", [user.id]);
  }
}
