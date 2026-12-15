// Assembles the local Guidon server that Guidon Desktop ships
// (docs/desktop-offline.md) into desktop/src-tauri/local-server/, plus the Node
// binary that runs it as desktop/src-tauri/binaries/guidon-node-<target triple>.
//
//   npm run build                       # at the repository root, first
//   npm ci --prefix desktop/local-server
//   node desktop/local-server/bundle.mjs
//
// Then build Desktop with tauri.local-server.conf.json merged in, which lists
// both as bundle resources (.github/workflows/desktop-release.yml). The Node
// binary is the one running this script, so build with the Node version the
// installer should carry, on the platform it is for.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const TAURI = path.join(ROOT, "desktop", "src-tauri");
const OUT = path.join(TAURI, "local-server");

const standalone = path.join(ROOT, ".next", "standalone");
if (!existsSync(path.join(standalone, "server.js"))) {
  throw new Error("No .next/standalone/server.js - run `npm run build` at the repository root first");
}
if (!existsSync(path.join(HERE, "node_modules", "@electric-sql", "pglite"))) {
  throw new Error("Run `npm ci --prefix desktop/local-server` first");
}

rmSync(OUT, { recursive: true, force: true });
const copy = (from, to) => cpSync(path.join(ROOT, from), path.join(OUT, to ?? from), { recursive: true });
cpSync(standalone, OUT, { recursive: true });
// What `next build` leaves out of standalone, and what the Dockerfile adds back.
copy(".next/static");
copy("public");
copy("scripts/migrate.mjs");
copy("src/db/migrations");
copy("src/db/bootstrap");
copy("src/db/desktop");
cpSync(path.join(HERE, "node_modules"), path.join(OUT, "node_modules"), { recursive: true });
cpSync(path.join(HERE, "launch.mjs"), path.join(OUT, "launch.mjs"));

// Installers drop symbolic links (and Windows can't count on them), but
// standalone links Turbopack's hashed externals (.next/node_modules/pg-<hash>,
// @sentry/...) to node_modules: copy what they point at instead. cpSync's own
// `dereference` only applies to the top-level source.
// Installer size: source maps, and image libraries for platforms Desktop never
// runs on (Desktop's Linux builds are glibc; sharp falls back to nothing worse
// than unoptimized images without the wasm build).
const prune = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      const target = realpathSync(full);
      rmSync(full);
      if (path.basename(dir) !== ".bin") cpSync(target, full, { recursive: true });
    } else if (entry.isDirectory()) {
      if (/^sharp-(.*musl.*|wasm32)$/.test(entry.name)) rmSync(full, { recursive: true });
      else prune(full);
    } else if (entry.name.endsWith(".map")) rmSync(full);
  }
};
prune(OUT);

const host = execFileSync("rustc", ["-vV"], { encoding: "utf8" }).match(/^host: (\S+)$/m)?.[1];
if (!host) throw new Error("Could not read the target triple from `rustc -vV`");
const binaries = path.join(TAURI, "binaries");
mkdirSync(binaries, { recursive: true });
const ext = process.platform === "win32" ? ".exe" : "";
cpSync(process.execPath, path.join(binaries, `guidon-node-${host}${ext}`));

console.log(`Local server bundled into ${path.relative(ROOT, OUT)}, Node ${process.version} for ${host}`);
