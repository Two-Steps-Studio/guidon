// Full application E2E. Always builds a clean copy and creates its own Docker DB.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, createHmac, generateKeyPairSync } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile, copyFile, cp, rm, access } from "node:fs/promises";
import { createServer as createHttpsServer } from "node:https";
import { request as httpRequest } from "node:http";
import { createServer as createNetServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { chromium,firefox,webkit,devices } from "playwright";
import { isolatedEnvironment,assertDisposablePath,allowBrowserRequest,shouldCopySource,skipWalkthrough } from "./isolation.mjs";
import { seedReleaseFixture } from "./seed.mjs";
import { releaseSmoke } from "./smoke.mjs";
import { authenticationCoverage } from "./authentication.mjs";
import { seedApiFixture } from "./api-fixture.mjs";
import { apiIsolation } from "./api-isolation.mjs";
import { feedbackCoverage } from "./feedback.mjs";
import { auditFollowupCoverage } from "./audit-followup.mjs";
import { uiPolishCoverage } from "./ui-polish.mjs";
import { boardLayoutCoverage } from "./board-layout.mjs";
import { agentClaimCoverage } from "./agent-claims.mjs";
import { projectModuleCoverage } from "./project-modules.mjs";
import { projectSectionCoverage } from "./project-sections.mjs";
import { smartLinkingCoverage } from "./smart-linking.mjs";
import { agentLoopCoverage } from "./agent-loop.mjs";
import { marketplaceCoverage } from "./marketplace.mjs";
import { moduleAutomationCoverage } from "./module-automations.mjs";
import { moduleSandboxCoverage } from "./module-sandbox.mjs";
import { taskEditingCoverage } from "./task-editing.mjs";
import { writeSafetyCoverage } from "./write-safety.mjs";
import { hideAiCoverage } from "./hide-ai.mjs";
import { quickAddCoverage } from "./quick-add.mjs";
import { aiChatBoundaryCoverage } from "./ai-chat.mjs";
import { mobileCoverage } from "./mobile.mjs";
import { npmCommand } from "./npm-command.mjs";
import { calendarEditingCoverage } from "./calendar-editing.mjs";
import { connectedAppsCoverage } from "./profile-connected-apps.mjs";
import { agentOnboardingCoverage } from "./agent-onboarding.mjs";
import { onboardingCoverage } from "./onboarding.mjs";
import { setupRequestCoverage } from "./setup-requests.mjs";
import { forbiddenStandaloneDirectories } from "../../scripts/standalone-package.mjs";
import assert from "node:assert/strict";

const root=fileURLToPath(new URL("../../",import.meta.url));
const designAuditMode=process.argv.includes("--design-audit");
const writeSafetyMode=process.argv.includes("--write-safety");
const searchMode=process.argv.includes("--search");
const landingAssetsMode=process.argv.includes("--landing-assets");
const landingMode=process.argv.includes("--landing");
const adminRbacMode=process.argv.includes("--admin-rbac");
const taskQueueMode=process.argv.includes("--task-queue");
const accessibilityMode=process.argv.includes("--accessibility-audit");
const mobileMode=process.argv.includes("--mobile-audit");
const includeAccessibility=process.argv.includes("--with-accessibility");
const onlyBrowser=process.argv.find(arg=>arg.startsWith("--browser="))?.slice("--browser=".length);
// --part=1|2 runs half of the full pass (CI splits Chromium over two jobs); without it, all of it.
const part=Number(process.argv.find(arg=>arg.startsWith("--part="))?.slice("--part=".length)??0);
assert.ok([0,1,2].includes(part),"--part must be 1 or 2");
const runId=randomBytes(6).toString("hex");
const artifacts=path.join(root,"output/e2e",runId);
await mkdir(artifacts,{recursive:true});
const directory=await mkdtemp(path.join(os.tmpdir(),"guidon-e2e-"));
await writeFile(path.join(directory,".guidon-e2e-run.json"),JSON.stringify({runId}));
const container=`guidon-e2e-${runId}`;
const environment=isolatedEnvironment(process.env,{});
// Disposable test-only signing identity; never forwarded from the operator.
environment.AGENT_AUTH_PRIVATE_KEY=JSON.stringify(generateKeyPairSync("ed25519").privateKey.export({format:"jwk"}));
environment.GITHUB_APP_WEBHOOK_SECRET=randomBytes(32).toString("hex");
environment.MODULE_SIGNING_KEY=JSON.stringify(generateKeyPairSync("ed25519").privateKey.export({format:"jwk"}));
const controller=new AbortController();
// Aborting also stops the production server (spawned with this signal), so
// the limit must cover the build plus a whole browser pass; CI runs one
// browser per job (--browser=<name>); the Chromium pass alone takes ~24 min.
const deadline=setTimeout(()=>controller.abort(new Error("E2E global timeout")),50*60*1000);
let app,proxy,client;
let appLog="";
let phase="source-copy";
let completed=false;
const results=[];
const runNpm=(args)=>{const npm=npmCommand(args);return run(npm.command,npm.args);};

function run(command,args,options={}){
  return new Promise((resolve,reject)=>{
    const child=spawn(command,args,{cwd:directory,env:environment,windowsHide:true,signal:controller.signal,...options});
    let output="";
    child.stdout?.on("data",chunk=>{output+=chunk;});child.stderr?.on("data",chunk=>{output+=chunk;});
    child.on("error",reject);child.on("close",code=>code===0?resolve(output):reject(new Error(`${path.basename(command)} ${args[0]} failed (${code}):\n${output.slice(-6000)}`)));
  });
}
async function port(){const server=createNetServer();await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));const value=server.address().port;await new Promise(resolve=>server.close(resolve));return value;}
async function waitFor(check,label){for(let i=0;i<120;i++){controller.signal.throwIfAborted();try{if(await check())return;}catch{}await new Promise(resolve=>setTimeout(resolve,500));}throw new Error(`Timed out waiting for ${label}`);}
try{
  console.log("E2E: isolated source copy and fresh PostgreSQL container");
  const tracked=spawnSync("git",["ls-files","-co","--exclude-standard","-z"],{cwd:root,encoding:"utf8",windowsHide:true});
  if(tracked.status!==0)throw new Error("Could not inventory source files");
  for(const name of new Set(tracked.stdout.split("\0").filter(Boolean))){
    if(!shouldCopySource(name))continue;
    const target=path.resolve(directory,name);
    if(!target.startsWith(directory+path.sep))throw new Error("Source path escaped test directory");
    await mkdir(path.dirname(target),{recursive:true});await copyFile(path.join(root,name),target);
  }
  if (landingMode) {
    const { pricingFixturePage } = await import("./landing-pricing.mjs");
    const fixtureDirectory = path.join(directory, "src/app/auth/e2e-pricing");
    await mkdir(fixtureDirectory, {recursive:true});
    await writeFile(path.join(fixtureDirectory, "page.tsx"), pricingFixturePage);
  }
  const dbPassword=randomBytes(18).toString("hex");
  phase="database";
  const database=`guidon_e2e_${runId}`;
  await run("docker",["run","--rm","-d","--name",container,"-e","POSTGRES_USER=guidon_e2e","-e",`POSTGRES_PASSWORD=${dbPassword}`,"-e",`POSTGRES_DB=${database}`,"-p","127.0.0.1::5432","postgres:17-alpine"]);
  const binding=JSON.parse(await run("docker",["inspect","--format",'{{json .NetworkSettings.Ports}}',container]));
  const dbPort=binding["5432/tcp"][0].HostPort;
  const connectionString=`postgresql://guidon_e2e:${dbPassword}@127.0.0.1:${dbPort}/${database}`;
  await waitFor(async()=>{const probe=new pg.Client({connectionString});try{await probe.connect();return true;}finally{await probe.end();}},"test database");
  const appPort=await port();const tlsPort=await port();const origin=`https://127.0.0.1:${tlsPort}`;
  Object.assign(environment,{DATABASE_URL:connectionString,DATABASE_POOL_MAX:"4",AUTH_SECRET:randomBytes(32).toString("hex"),STORAGE_PROVIDER:"local",STORAGE_PATH:path.join(directory,"runtime-e2e-files"),APP_URL:origin,NEXT_PUBLIC_APP_URL:origin,ADMIN_EMAILS:"alpha@guidon.example.test",GUIDON_SHOW_CUSTOM_MODULE_NAVIGATION:"true"});
  if(adminRbacMode)environment.PLATFORM_ADMIN_ACCESS="grants";
  // Generated non-secret canaries prove that packaging excludes configuration,
  // default/custom local storage and diagnostic output, preserving the source.
  const canaries=[".env.production","storage/package-canary.txt","runtime-e2e-files/package-canary.txt","output/package-canary.txt"];
  for(const name of canaries){await mkdir(path.dirname(path.join(directory,name)),{recursive:true});await writeFile(path.join(directory,name),"GUIDON_PACKAGE_CANARY=disposable-not-a-secret\n");}
  // No inherited provider/email/billing/production secrets, no .env files.
  console.log("E2E: clean npm ci, migrations and production build");
  phase="install";
  await writeFile(path.join(artifacts,"install.log"),await runNpm(["ci","--no-audit","--no-fund"]));
  phase="migrations";
  await writeFile(path.join(artifacts,"migrations.log"),await run(process.execPath,["scripts/migrate.mjs"]));
  client=new pg.Client({connectionString});await client.connect();const fixture=await seedReleaseFixture(client);
  const api=await seedApiFixture(client,fixture);
  await client.query("INSERT INTO public.feedback(user_id,message) VALUES($1,'Legacy E2E feedback')",[fixture.users[0].id]);
  const payload=Buffer.from(JSON.stringify({sub:fixture.users[0].id,exp:Math.floor(Date.now()/1000)-60})).toString("base64url");
  const expired=`${payload}.${createHmac("sha256",environment.AUTH_SECRET).update(payload).digest("base64url")}`;
  const forgedPayload=Buffer.from(JSON.stringify({sub:fixture.users[1].id,exp:Math.floor(Date.now()/1000)+3600})).toString("base64url");
  const invalidSessions=[expired,`${forgedPayload}.${expired.split(".")[1]}`,"malformed-session"];
  phase="build";
  await writeFile(path.join(artifacts,"build.log"),await runNpm(["run","build"]));
  const standalone=path.join(directory,".next/standalone");
  for(const name of [...forbiddenStandaloneDirectories,"runtime-e2e-files",".env.production",".env"]){await assert.rejects(access(path.join(standalone,name)),{code:"ENOENT"},`Forbidden artifact shipped: ${name}`);}
  for(const name of canaries)assert.equal(await readFile(path.join(directory,name),"utf8"),"GUIDON_PACKAGE_CANARY=disposable-not-a-secret\n");
  console.log("E2E: configuration/data canaries absent from standalone; source intact");
  phase="server-start";
  // Next may trace a subset of public assets into standalone. Merge the complete
  // build assets, just as a standalone deployment does, even if directories exist.
  await cp(path.join(directory,"public"),path.join(standalone,"public"),{recursive:true});
  await cp(path.join(directory,".next/static"),path.join(standalone,".next/static"),{recursive:true});
  app=spawn(process.execPath,["--require",path.join(directory,"tests/e2e/network-guard.cjs"),"server.js"],{cwd:standalone,env:{...environment,NODE_ENV:"production",HOSTNAME:"127.0.0.1",PORT:String(appPort)},windowsHide:true,signal:controller.signal});
  app.stdout.on("data",chunk=>{appLog+=chunk;});app.stderr.on("data",chunk=>{appLog+=chunk;});app.on("error",()=>{});
  // A 502 from the proxy below with nothing in app.log: say whether the server died (OOM kill = signal).
  app.on("exit",(code,signal)=>{appLog+=`\n[e2e] production server exited: code=${code} signal=${signal}\n`;});
  await waitFor(async()=>{const response=await fetch(`http://127.0.0.1:${appPort}/api/health`,{signal:AbortSignal.timeout(3000)});return response.ok;},"production server");
  let openssl="openssl";
  if(process.platform==="win32"){const gitOpenSsl="C:\\Program Files\\Git\\usr\\bin\\openssl.exe";try{await access(gitOpenSsl);openssl=gitOpenSsl;}catch{}}
  await run(openssl,["req","-x509","-newkey","rsa:2048","-nodes","-keyout","test.key","-out","test.crt","-days","1","-subj","/CN=localhost","-addext","subjectAltName=DNS:localhost,IP:127.0.0.1"]);
  proxy=createHttpsServer({key:await readFile(path.join(directory,"test.key")),cert:await readFile(path.join(directory,"test.crt"))},(request,response)=>{
    const upstream=httpRequest({hostname:"127.0.0.1",port:appPort,path:request.url,method:request.method,headers:{...request.headers,"x-forwarded-proto":"https","x-forwarded-host":request.headers.host}},remote=>{response.writeHead(remote.statusCode,remote.headers);remote.pipe(response);});
    upstream.on("error",error=>{
      appLog+=`[e2e proxy] ${request.method} ${request.url.split("?")[0]}: ${error.code ?? error.message}\n`;
      if(response.destroyed)return;
      if(response.headersSent){response.destroy();return;}
      response.writeHead(502);response.end();
    });
    request.on("aborted",()=>upstream.destroy());request.pipe(upstream);
  });
  await new Promise(resolve=>proxy.listen(tlsPort,"127.0.0.1",resolve));
  phase="api-mcp";
  results.push(await apiIsolation({origin,fixture,api,client}));
  const {attachmentApiCoverage}=await import("./task-attachments.mjs");
  results.push(await attachmentApiCoverage({origin,fixture,api,client,storagePath:environment.STORAGE_PATH}));
  if (landingAssetsMode) {
    const owner=fixture.users[0];
    // Names/data are fictional and confined to this run's newly-created database.
    await client.query("UPDATE profiles SET full_name='Alex Morgan' WHERE id=$1",[owner.id]);
    // Remove only this disposable run's synthetic API-isolation workspace so
    // its test names/activity cannot appear in marketing captures.
    await client.query("DELETE FROM organizations WHERE id=$1",[owner.organizationId]);
    const seedOutput=await run(process.execPath,["scripts/landing/seed-demo.mjs"],{env:{...environment,DEMO_USER_EMAIL:owner.email}});
    const projectId=/DEMO_PROJECT_ID=([0-9a-f-]+)/.exec(seedOutput)?.[1];
    const taskId=/DEMO_TASK_ID=([0-9a-f-]+)/.exec(seedOutput)?.[1];
    assert.ok(projectId&&taskId,"Disposable demo was seeded");
    // Keep the demo's explicitly authored activity, not bulk-seeding noise.
    await client.query("DELETE FROM activity_logs WHERE user_id=$1 AND actor_label IS NULL",[owner.id]);
    await run(process.execPath,["scripts/landing/capture.mjs"],{env:{...environment,BASE_URL:origin,DEMO_USER_EMAIL:owner.email,DEMO_USER_PASSWORD:fixture.password,DEMO_PROJECT_ID:projectId,DEMO_TASK_ID:taskId,LANDING_CAPTURE_OUTPUT:path.join(artifacts,"landing-assets"),LANDING_CAPTURE_TEST_TLS:"1"}});
    results.push({mode:"disposable-landing-asset-capture",outcome:"passed"});
  }
  const browsers=Object.entries(landingAssetsMode?{}:{chromium,firefox,webkit}).filter(([name])=>!onlyBrowser||name===onlyBrowser);
  if(onlyBrowser&&browsers.length===0)throw new Error(`Unknown --browser=${onlyBrowser}`);
  for(const [name,browserType] of browsers){
    phase=name;
    console.log(`E2E: ${name} real login, private projects and session smoke`);
    const browser=await browserType.launch();
    const context=await browser.newContext({...(mobileMode?{hasTouch:true,isMobile:name!=='firefox',deviceScaleFactor:2,userAgent:devices[name==='webkit'?'iPhone 13':'Pixel 7'].userAgent}:{}),ignoreHTTPSErrors:true,locale:"en-US",viewport:mobileMode?{width:375,height:812}:{width:1440,height:1000},recordVideo:{dir:path.join(artifacts,name)}});
    const blocked=[];
    await skipWalkthrough(context,fixture.users.map(user=>user.id));
    await context.route("**/*",route=>allowBrowserRequest(route.request().url(),origin)?route.continue():(blocked.push(new URL(route.request().url()).origin),route.abort()));
    await context.tracing.start({screenshots:true,snapshots:true,sources:true});
    // WebKit on the CI runner sometimes takes over 15 s to fire a page's load event (a
    // different page each run, also in code a change doesn't touch); it gets 30 s.
    const page=await context.newPage();page.setDefaultTimeout(name==='webkit'?30000:15000);
    const started=Date.now();
    try{
      if(adminRbacMode){
        const { adminRbacCoverage } = await import("./admin-rbac.mjs");
        await adminRbacCoverage({page,origin,fixture,client});
      }else if(searchMode){
        const { searchDiagnosticsCoverage } = await import("./search-diagnostics.mjs");
        await searchDiagnosticsCoverage({page,origin,fixture,client,browserName:name,artifacts});
      }else if(landingMode){
        const { motionCoverage } = await import("./motion.mjs");
        const { landingPricingCoverage } = await import("./landing-pricing.mjs");
        await motionCoverage({page,origin,browserName:name,artifacts});
        await landingPricingCoverage({page,origin,browserName:name,artifacts,fixture});
      }else if(writeSafetyMode){
        await writeSafetyCoverage({page,context,origin,fixture,client,browserName:name,artifacts});
      }else if(taskQueueMode){
        const {taskQueueCoverage}=await import("./task-queue.mjs");
        await taskQueueCoverage({page,context,origin,fixture,client,browserName:name,artifacts,storagePath:environment.STORAGE_PATH,authSecret:environment.AUTH_SECRET});
      }else if(mobileMode){
        await mobileCoverage({page,context,origin,fixture,client,browserName:name,artifacts});
      }else if(accessibilityMode){
        const {accessibilityCoverage}=await import("./accessibility.mjs");
        await accessibilityCoverage({page,context,origin,fixture,browserName:name,artifacts});
      }else if(designAuditMode){
        const {designAudit}=await import("./design-audit.mjs");
        await designAudit({page,context,origin,fixture,browserName:name,artifacts});
      }else{
      if(part!==2){
        await releaseSmoke({page,context,origin,fixture});
        await authenticationCoverage({page,context,origin,fixture,browserName:name,invalidSessions});
        if(name==="chromium") {
          const { searchDiagnosticsCoverage } = await import("./search-diagnostics.mjs");
          await searchDiagnosticsCoverage({page,origin,fixture,client,browserName:name,artifacts});
          await page.goto(origin+"/dashboard");
        }
        await onboardingCoverage({page,context,origin,fixture,client,browserName:name});
        await setupRequestCoverage({page,context,origin,fixture,client,browserName:name});
        await agentClaimCoverage({page,context,origin,fixture,client,connectionString,browserName:name,artifacts});
        await feedbackCoverage({page,context,origin,fixture,client,browserName:name,artifacts});
        await boardLayoutCoverage({page,origin,fixture,client,browserName:name,artifacts});
        if(name==="chromium")await uiPolishCoverage({page,context,origin,fixture,client,artifacts});
        if(name==="chromium") {
          const {taskQueueCoverage}=await import("./task-queue.mjs");
          await taskQueueCoverage({page,context,origin,fixture,client,browserName:name,artifacts,storagePath:environment.STORAGE_PATH,authSecret:environment.AUTH_SECRET});
          await page.goto(origin+"/auth/logout");
          await page.waitForURL(url=>url.pathname==="/");
        }
        if(name==="chromium")await auditFollowupCoverage({page,origin,fixture,client,artifacts});
        assert.equal((await client.query("SELECT 1 FROM auth.users WHERE email=$1",[`weak-${name}@guidon.example.test`])).rowCount,0,"Rejected signup must not create a database user");
        assert.equal((await client.query("SELECT 1 FROM auth.users WHERE email=$1",[`signup-${name}@guidon.example.test`])).rowCount,1,"Real signup must create exactly one user");
      }
      if(part!==1){
        await projectModuleCoverage({page,context,origin,fixture,client,browserName:name,artifacts});
        await projectSectionCoverage({page,context,origin,fixture,client,browserName:name,artifacts});
        // Registry rules are server-side; one browser keeps the run inside its time budget.
        if(name==="chromium")await marketplaceCoverage({page,context,origin,fixture,client,browserName:name,artifacts});
        if(name==="chromium")await moduleAutomationCoverage({page,context,origin,fixture,client,browserName:name});
        if(name==="chromium")await smartLinkingCoverage({page,context,origin,fixture,client,browserName:name,webhookSecret:environment.GITHUB_APP_WEBHOOK_SECRET});
        // The whole agent loop over MCP, webhook and dialog; server-side rules, one browser.
        if(name==="chromium")await agentLoopCoverage({page,context,origin,fixture,client,browserName:name,webhookSecret:environment.GITHUB_APP_WEBHOOK_SECRET});
        // Worker/iframe isolation is the browser's, so this one runs everywhere.
        await moduleSandboxCoverage({page,context,origin,fixture,client,browserName:name,artifacts});
        await taskEditingCoverage({page,context,origin,fixture,client,browserName:name,artifacts});
        // Offline and lost responses differ per browser engine, so all three run it.
        await writeSafetyCoverage({context,origin,fixture,client,browserName:name,artifacts});
        // The setting and what it hides are server-side; one browser covers it.
        if(name==="chromium")await hideAiCoverage({context,origin,fixture,client,browserName:name,artifacts});
        await quickAddCoverage({context,origin,fixture,client,browserName:name,artifacts});
        await calendarEditingCoverage({page,context,origin,fixture,client,browserName:name});
        await connectedAppsCoverage({page,context,origin,fixture,client,browserName:name});
        // Key status and starter tasks are server-side; one browser covers the dialog.
        if(name==="chromium")await agentOnboardingCoverage({page,context,origin,fixture,client,browserName:name});
        await aiChatBoundaryCoverage({page,context,origin,fixture,client});
        const {appleDesignCoverage}=await import("./apple-design.mjs");
        await appleDesignCoverage({page,context,origin,fixture,client,browserName:name,artifacts});
        if(includeAccessibility){
          const {accessibilityCoverage}=await import("./accessibility.mjs");
          await accessibilityCoverage({page,context,origin,fixture,browserName:name,artifacts});
        }
      }
      }
      results.push({browser:name,...(part?{part}:{}),outcome:designAuditMode?"evidence-collected":"passed",durationMs:Date.now()-started,blockedOrigins:[...new Set(blocked)]});console.log(`${designAuditMode?"collected":"pass"} ${name}`);
    }
    catch(error){await page.screenshot({path:path.join(artifacts,`${name}-failed.png`),fullPage:true});results.push({browser:name,outcome:"failed",error:error.message,durationMs:Date.now()-started});throw error;}
    finally{await context.tracing.stop({path:path.join(artifacts,`${name}-trace.zip`)});await context.close();await browser.close();await writeFile(path.join(artifacts,"app.log"),appLog);}
  }
  for(const secret of [...Object.values(api.keys),...invalidSessions,fixture.password,environment.AUTH_SECRET,environment.AGENT_AUTH_PRIVATE_KEY,environment.MODULE_SIGNING_KEY,environment.GITHUB_APP_WEBHOOK_SECRET,dbPassword])assert.equal(appLog.includes(secret),false,"Application log must not contain credentials");
  assert.equal(appLog.includes('ENVIRONMENT_FALLBACK'),false,'Server formatting must not fall back to environment-dependent dates or relative times');
  completed=true;
}finally{
  clearTimeout(deadline);
  await writeFile(path.join(artifacts,"app.log"),appLog);
  await writeFile(path.join(artifacts,"results.json"),JSON.stringify({runId,mode:landingAssetsMode?"landing-asset-capture":searchMode?"search-isolated-production-build":landingMode?"landing-isolated-production-build":mobileMode?"mobile-isolated-self-hosted":accessibilityMode?"accessibility-isolated-self-hosted":designAuditMode?"design-audit-isolated-self-hosted":"isolated-self-hosted-production-build",outcome:completed?(designAuditMode?"evidence-collected":"passed"):"failed",phase,results},null,2));
  if(proxy)await new Promise(resolve=>proxy.close(resolve));
  if(app){app.kill();await new Promise(resolve=>{app.once("exit",resolve);setTimeout(()=>{app.kill("SIGKILL");resolve();},3000).unref();});}
  await client?.end();
  // Exact unique container created by this run; no volumes or other stacks.
  spawnSync("docker",["rm","-f",container],{windowsHide:true,stdio:"ignore",timeout:15000});
  await rm(assertDisposablePath(directory),{recursive:true,force:true,maxRetries:3,retryDelay:500});
  console.log(`E2E artifacts: ${path.relative(root,artifacts)}`);
}
