// Guidon Desktop's local server: the whole Guidon web app running on this
// computer, on an embedded database, so Desktop works without a connection
// (docs/desktop-offline.md). bundle.mjs copies this file next to the Next
// standalone server.js; the Tauri app (src-tauri/src/local.rs) runs it with
// the bundled Node and loads the URL it prints.
//
//   GUIDON_DATA_DIR=<dir> node launch.mjs
//
// Prints `GUIDON_LOCAL_READY <url>` once the app answers. Exits when its
// stdin closes (Desktop quitting, or crashing) so the database is closed
// cleanly and no orphan keeps the port.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import pg from "pg";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOST = "127.0.0.1";
// Fixed so the page's origin (and its localStorage) stays the same across
// launches; another free port only when something else holds it.
const PREFERRED_PORT = 47803;

const dataDir = process.env.GUIDON_DATA_DIR;
if (!dataDir) throw new Error("GUIDON_DATA_DIR is not set");
const dbDir = path.join(dataDir, "db");
const storageDir = path.join(dataDir, "storage");
mkdirSync(dbDir, { recursive: true });
mkdirSync(storageDir, { recursive: true });

/** Signs sessions and storage URLs; made once per install, kept beside the data it protects. */
function authSecret() {
  const file = path.join(dataDir, "auth-secret");
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    const secret = randomBytes(32).toString("base64url");
    writeFileSync(file, secret, { mode: 0o600 });
    return secret;
  }
}

function listenable(port) {
  return new Promise((resolve) => {
    const probe = createServer()
      .once("error", () => resolve(null))
      .listen(port, HOST, () => {
        const { port: bound } = probe.address();
        probe.close(() => resolve(bound));
      });
  });
}

async function freePort(preferred) {
  return (preferred && (await listenable(preferred))) || listenable(0);
}

function run(script, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { env, stdio: ["ignore", "inherit", "inherit"] });
    child.once("error", reject);
    child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${script} exited with ${code}`))));
  });
}

async function waitForHealth(url) {
  for (let attempt = 0; attempt < 600; attempt++) {
    try {
      if ((await fetch(`${url}/api/health`)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("the local Guidon server did not start");
}

const db = await PGlite.create(dbDir, { extensions: { pgcrypto } });
// More than one: each server bundle keeps its own pool. pglite-socket keeps a
// transaction's queries on its own connection, so withUser's SET LOCAL stays
// isolated - never set session-level state on these connections.
const dbPort = await freePort();
const dbServer = new PGLiteSocketServer({ db, host: HOST, port: dbPort, maxConnections: 20 });
await dbServer.start();

let closing = false;
async function shutdown(code = 0) {
  if (closing) return;
  closing = true;
  await dbServer.stop().catch(() => {});
  await db.close().catch(() => {});
  process.exit(code);
}
process.stdin.on("end", () => shutdown()).on("error", () => shutdown()).resume();
process.on("SIGINT", () => shutdown());
process.on("SIGTERM", () => shutdown());

const port = await freePort(PREFERRED_PORT);
const url = `http://${HOST}:${port}`;
Object.assign(process.env, {
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
  HOSTNAME: HOST,
  PORT: String(port),
  APP_URL: url,
  DATABASE_URL: `postgres://postgres@${HOST}:${dbPort}/postgres`,
  STORAGE_PROVIDER: "local",
  STORAGE_PATH: storageDir,
  AUTH_SECRET: authSecret(),
  GUIDON_DESKTOP_LOCAL: "1",
});

try {
  await run(path.join(HERE, "scripts", "migrate.mjs"), process.env);
  // The desktop's own tables (src/db/desktop), never part of a server's schema.
  const desktopSql = path.join(HERE, "src", "db", "desktop");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    for (const file of readdirSync(desktopSql).filter((name) => name.endsWith(".sql")).sort()) {
      await client.query(readFileSync(path.join(desktopSql, file), "utf8"));
    }
  } finally {
    await client.end();
  }
  await import(pathToFileURL(path.join(HERE, "server.js")).href);
  await waitForHealth(url);
} catch (error) {
  console.error(error);
  await shutdown(1);
}
console.log(`GUIDON_LOCAL_READY ${url}`);
