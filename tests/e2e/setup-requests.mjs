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
  const login = async (address, landing) => {
    await context.clearCookies(); await page.goto(`${origin}/auth/login`); await page.waitForLoadState("networkidle");
    await page.locator("#email").fill(address); await page.locator("#password").fill(fixture.password);
    await page.locator('button[type="submit"]').click();
    // A new account goes on from /dashboard to /start; leaving in between aborts the next goto.
    await page.waitForURL((url) => url.pathname === landing); await page.getByRole("heading", { level: 1 }).waitFor();
    // WebKit can still be finishing that redirect after the heading shows.
    await page.waitForLoadState("networkidle");
  };
  try {
    assert.equal((await api({ action: "create_project", name })).status, 400, "Without an organization the agent is told to name one");
    assert.equal((await api({ action: "update_project", project_id: fixture.users[0].projectId, name: "Taken over" })).status, 404, "Someone else's project can't be asked about");
    const ask = { action: "create_project", name, template: "personal", new_organization: `Home ${browserName}` };
    const first = await api(ask), again = await api(ask);
    assert.equal(first.status, 201); assert.equal(again.body.created, false); assert.equal(again.body.request.id, first.body.request.id);
    assert.equal((await api({ action: "create_organization", name: `Unwanted ${browserName}` })).status, 201);
    assert.equal((await projects()).length, 0, "Asking creates nothing");

    await login(fixture.users[0].email, "/dashboard"); await page.goto(`${origin}/today`); await page.getByRole("heading", { level: 1 }).waitFor();
    assert.equal(await page.getByText(name).count(), 0, "Nobody else sees the request");

    await login(email, "/start"); await page.goto(`${origin}/today`);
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

    // One plan for the whole project: the unticked change and the one edited meanwhile stay as they are.
    const { id: projectId } = (await client.query("SELECT id FROM public.projects WHERE created_by=$1", [user.id])).rows[0];
    const add = async (title) => (await client.query("INSERT INTO public.tasks(project_id,title,created_by) VALUES($1,$2,$3) RETURNING id", [projectId, title, user.id])).rows[0].id;
    const [keep, twin, vague, edited, left] = [await add("Book the dentist"), await add("book the dentist"), await add("thing"), await add("Old name"), await add("Leave me")];
    const memory = (await client.query("INSERT INTO public.project_memory(project_id,content,memory_type,created_by) VALUES($1,'School ends at 3 pm','fact',$2) RETURNING id", [projectId, user.id])).rows[0].id;
    await client.query("UPDATE public.api_keys SET scopes=ARRAY['tasks:read','tasks:write','project:read','project:write'] WHERE user_id=$1", [user.id]);
    const organize = `${origin}/api/v1/projects/${projectId}/organize`, headers = { authorization: `Bearer ${token}` };
    const inventory = await (await context.request.get(organize, { headers })).text();
    for (const id of [keep, twin, vague, memory]) assert.ok(inventory.includes(id), "The inventory names every item");
    const changes = [
      { type: "task", id: twin, duplicate_of: keep },
      { type: "task", id: vague, set: { title: "Buy a gift for grandma", priority: "high" } },
      { type: "task", id: edited, set: { title: "New name" } },
      { type: "task", id: left, set: { title: "Changed" } },
      { type: "memory", id: memory, delete: true },
    ];
    const foreign = (await client.query("SELECT id FROM public.tasks WHERE project_id=$1 LIMIT 1", [fixture.users[0].projectId])).rows[0].id;
    assert.equal((await context.request.post(organize, { headers, data: { changes: [{ type: "task", id: foreign, set: { title: "x" } }] } })).status(), 400, "Only this project's items");
    assert.equal((await context.request.post(organize, { headers, data: { changes } })).status(), 201);
    await client.query("UPDATE public.tasks SET title='Renamed by hand' WHERE id=$1", [edited]);
    await page.goto(`${origin}/today`); await page.getByText("Buy a gift for grandma").waitFor();
    assert.equal((await client.query("SELECT 1 FROM public.tasks WHERE title='thing' AND project_id=$1", [projectId])).rowCount, 1, "A plan alone changes nothing");
    await page.getByRole("checkbox", { name: /Leave me/ }).uncheck();
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await page.getByText(/1 change was left out/).waitFor();
    const after = Object.fromEntries((await client.query("SELECT id,title,priority,is_done FROM public.tasks WHERE project_id=$1", [projectId])).rows.map((row) => [row.id, row]));
    assert.deepEqual([after[keep].is_done, after[twin].is_done, after[vague].title, after[vague].priority, after[edited].title, after[left].title], [false, true, "Buy a gift for grandma", "high", "Renamed by hand", "Leave me"]);
    assert.equal((await client.query("SELECT content FROM public.task_comments WHERE task_id=$1", [twin])).rows[0]?.content, 'Duplicate of "Book the dentist".');
    assert.equal((await client.query("SELECT 1 FROM public.project_memory WHERE id=$1", [memory])).rowCount, 0);
    const { result } = (await api()).body.requests[0];
    assert.deepEqual([result.done, result.skipped.length], [3, 1]);
  } finally {
    await page.goto(origin); await page.waitForLoadState("networkidle"); await context.clearCookies();
    await client.query("DELETE FROM public.organizations WHERE created_by=$1", [user.id]);
    await client.query("DELETE FROM auth.users WHERE id=$1", [user.id]);
  }
}
