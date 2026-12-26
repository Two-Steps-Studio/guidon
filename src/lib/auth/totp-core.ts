import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Codes of authenticator apps (RFC 6238: SHA-1, 6 digits, 30 seconds - the
 * only settings every app supports) and the recovery code. Pure -
 * tests/auth/two-factor.test.mjs.
 */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_MS = 30_000;

/** RFC 4648 base32 without padding, the form authenticator apps take. */
export function base32(bytes: Uint8Array): string {
  const bits = Array.from(bytes, (byte) => byte.toString(2).padStart(8, "0")).join("");
  return (bits.match(/.{1,5}/g) ?? []).map((chunk) => ALPHABET[parseInt(chunk.padEnd(5, "0"), 2)]).join("");
}

function fromBase32(text: string): Buffer {
  const bits = Array.from(text, (char) => ALPHABET.indexOf(char).toString(2).padStart(5, "0")).join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
}

export const newTotpSecret = () => base32(randomBytes(20));

export function totpUri(secret: string, account: string): string {
  return `otpauth://totp/${encodeURIComponent(`Guidon:${account}`)}?secret=${secret}&issuer=Guidon`;
}

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", fromBase32(secret)).update(counter).digest();
  const offset = mac[19] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/**
 * The time step `code` belongs to, or null when it is wrong. One step either
 * way is allowed for a phone clock that is slightly off; a step at or before
 * `lastStep` was already used.
 */
export function matchTotp(secret: string, code: string, lastStep: number, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / STEP_MS);
  for (const step of [current, current - 1, current + 1]) {
    if (step > lastStep && timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}

/** 100 random bits as XXXXX-XXXXX-XXXXX-XXXXX: too many to guess, so a plain hash is enough to store it. */
export function newRecoveryCode(): string {
  return base32(randomBytes(13)).slice(0, 20).match(/.{5}/g)!.join("-");
}

export function hashRecoveryCode(code: string): string {
  return createHash("sha256").update(code.toUpperCase().replace(/[^A-Z2-7]/g, "")).digest("hex");
}
