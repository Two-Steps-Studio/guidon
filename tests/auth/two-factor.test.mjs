// Two-step sign-in: authenticator codes against RFC 6238's published values,
// single use, the recovery code, and which Supabase sessions still owe a code.
import assert from "node:assert/strict";
import { base32, hashRecoveryCode, matchTotp, newRecoveryCode, newTotpSecret, totpCode, totpUri } from "../../src/lib/auth/totp-core.ts";
import { isSecondFactorPending } from "../../src/lib/auth/second-factor.ts";

// RFC 6238 appendix B (SHA-1), last six digits; RFC 4648 for the secret.
const secret = base32(Buffer.from("12345678901234567890"));
assert.equal(secret, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
for (const [seconds, code] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"]]) {
  assert.equal(totpCode(secret, Math.floor(seconds / 30)), code);
}

const now = 1234567890_000;
const step = Math.floor(now / 30_000);
assert.equal(matchTotp(secret, "005924", 0, now), step);
assert.equal(matchTotp(secret, "005924", step, now), null, "a used code doesn't work again");
for (const off of [-1, 1]) assert.equal(matchTotp(secret, totpCode(secret, step + off), 0, now), step + off, "a clock 30 seconds off is fine");
for (const off of [-2, 2]) assert.equal(matchTotp(secret, totpCode(secret, step + off), 0, now), null);
for (const bad of ["", "00592", "0059244", "abcdef", "００５９２４"]) assert.equal(matchTotp(secret, bad, 0, now), null);
assert.match(newTotpSecret(), /^[A-Z2-7]{32}$/);
assert.equal(totpUri("ABC", "a+b@c.pl"), "otpauth://totp/Guidon%3Aa%2Bb%40c.pl?secret=ABC&issuer=Guidon");

const recovery = newRecoveryCode();
assert.match(recovery, /^([A-Z2-7]{5}-){3}[A-Z2-7]{5}$/);
assert.equal(hashRecoveryCode(recovery), hashRecoveryCode(` ${recovery.toLowerCase().replaceAll("-", " ")} `), "typed loosely, still the same code");
assert.notEqual(hashRecoveryCode(recovery), hashRecoveryCode(newRecoveryCode()));

const token = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;
const on = { factors: [{ status: "verified" }] };
assert.equal(isSecondFactorPending(on, token({ aal: "aal1" })), true);
assert.equal(isSecondFactorPending(on, token({ aal: "aal2", name: "Łukasz ąćż??>>" })), false);
for (const unreadable of [undefined, "", "x.y", token({})]) assert.equal(isSecondFactorPending(on, unreadable), true, "unreadable means not finished");
for (const off of [{}, { factors: [] }, { factors: [{ status: "unverified" }] }]) assert.equal(isSecondFactorPending(off, token({ aal: "aal1" })), false);

console.log("pass two-step sign-in: RFC 6238 codes, clock drift, single use, recovery code, sessions that still owe a code");
