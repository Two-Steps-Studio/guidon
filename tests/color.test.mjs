// The colour picker's hex <-> HSL conversion (src/lib/color.ts).
import assert from "node:assert/strict";
import { hexToHsl, hslToHex } from "../src/lib/color.ts";

assert.deepEqual(hexToHsl("#ff0000"), { h: 0, s: 100, l: 50 });
assert.deepEqual(hexToHsl("#0066FF"), { h: 216, s: 100, l: 50 });
assert.deepEqual(hexToHsl("#ffffff"), { h: 0, s: 0, l: 100 });
assert.equal(hexToHsl("#06f"), null);
assert.equal(hexToHsl("red"), null);
assert.equal(hslToHex({ h: 360, s: 100, l: 50 }), "#ff0000");
assert.equal(hslToHex({ h: 0, s: 0, l: 0 }), "#000000");
// Every slider position gives a valid colour that stays within one step of itself.
for (let h = 0; h <= 360; h += 15) for (let l = 10; l <= 90; l += 10) {
  const hex = hslToHex({ h, s: 80, l });
  assert.match(hex, /^#[0-9a-f]{6}$/);
  const back = hexToHsl(hex);
  assert.ok(Math.min(Math.abs(back.h - (h % 360)), 360 - Math.abs(back.h - (h % 360))) <= 2 && Math.abs(back.l - l) <= 1, `${h}/${l} -> ${hex}`);
}
console.log("  pass  colour conversion");
