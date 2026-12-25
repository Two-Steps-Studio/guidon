// Every client component's translations reach the browser: signed-in pages leave
// some namespaces out (src/i18n/client-messages.ts), and a missing one shows its raw key.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { PUBLIC_CLIENT_NAMESPACES, appMessages, pickMessages } from "../src/i18n/client-messages.ts";

const all = JSON.parse(readFileSync("messages/en.json", "utf8"));
const sent = {
  app: appMessages(all),
  admin: appMessages(all, true),
  public: pickMessages(all, PUBLIC_CLIENT_NAMESPACES),
};
const at = (messages, path) => path.split(".").reduce((node, key) => node?.[key], messages);

let checked = 0;
for (const file of execFileSync("git", ["ls-files", "src/*.tsx", "src/*.ts"], { encoding: "utf8" }).trim().split("\n")) {
  const page = file.startsWith("src/app/admin/") ? "admin" : /^src\/(app\/start\/|components\/landing\/)/.test(file) ? "public" : "app";
  for (const [, namespace] of readFileSync(file, "utf8").matchAll(/useTranslations\(\s*["']([\w.]+)["']/g)) {
    checked += 1;
    // The start wizard reads only settings.labelStarter, which is all it gets.
    if (page === "public" && namespace === "settings") continue;
    assert.deepEqual(at(sent[page], namespace), at(all, namespace), `${file} uses "${namespace}", which the ${page} pages don't send`);
  }
}
assert.ok(checked > 100, `only ${checked} useTranslations calls found`);
assert.equal(sent.app.admin.pii, undefined, "admin texts stay off ordinary pages");
console.log(`client messages: ok (${checked} uses)`);
