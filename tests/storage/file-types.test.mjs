// The Files page must not offer a file type the server then refuses.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseByteRange } from "../../src/lib/storage/byte-range.ts";
import { ALLOWED_FILE_EXTENSIONS, SAFE_INLINE_EXTENSION_TO_MIME } from "../../src/lib/storage/storage-constants.ts";

const browser = readFileSync(new URL("../../src/app/projects/[id]/files/files-browser.tsx", import.meta.url), "utf8");
const offered = browser.match(/accept="([^"]+)"/)[1].split(",");
assert.ok(offered.includes(".mp3") && offered.includes(".mp4"));
for (const extension of offered) assert.ok(ALLOWED_FILE_EXTENSIONS.includes(extension), `${extension} is offered but refused`);

// Anything a browser could run as a document stays a forced download.
for (const extension of ["svg", "html", "xml"]) assert.ok(!(extension in SAFE_INLINE_EXTENSION_TO_MIME), extension);
for (const mime of Object.values(SAFE_INLINE_EXTENSION_TO_MIME)) assert.match(mime, /^(image\/(jpeg|png|gif|webp)|application\/pdf|audio\/|video\/)/);

// Range headers of a media player, on a 1000-byte file.
for (const [header, expected] of [
  ["bytes=0-", { start: 0, end: 999 }],
  ["bytes=100-199", { start: 100, end: 199 }],
  ["bytes=900-5000", { start: 900, end: 999 }],
  ["bytes=-200", { start: 800, end: 999 }],
  ["bytes=-5000", { start: 0, end: 999 }],
]) assert.deepEqual(parseByteRange(header, 1000), expected, header);
for (const header of [null, "", "bytes=-", "bytes=-0", "bytes=1000-", "bytes=5-1", "bytes=0-1,5-6", "items=0-1"]) assert.equal(parseByteRange(header, 1000), null, String(header));
assert.equal(parseByteRange("bytes=0-", 0), null);

console.log("file types: ok");
