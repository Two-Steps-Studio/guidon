// The Files page must not offer a file type the server then refuses.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ALLOWED_FILE_EXTENSIONS, SAFE_INLINE_EXTENSION_TO_MIME } from "../../src/lib/storage/storage-constants.ts";

const browser = readFileSync(new URL("../../src/app/projects/[id]/files/files-browser.tsx", import.meta.url), "utf8");
const offered = browser.match(/accept="([^"]+)"/)[1].split(",");
assert.ok(offered.includes(".mp3") && offered.includes(".mp4"));
for (const extension of offered) assert.ok(ALLOWED_FILE_EXTENSIONS.includes(extension), `${extension} is offered but refused`);

// Anything a browser could run as a document stays a forced download.
for (const extension of ["svg", "html", "xml"]) assert.ok(!(extension in SAFE_INLINE_EXTENSION_TO_MIME), extension);
for (const mime of Object.values(SAFE_INLINE_EXTENSION_TO_MIME)) assert.match(mime, /^(image\/(jpeg|png|gif|webp)|application\/pdf|audio\/|video\/)/);

console.log("file types: ok");
