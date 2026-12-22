import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

/** A uniformly random numeric code from the OS CSPRNG. Math.random() is predictable; never use it for secrets. */
export function generateCode(length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) out += randomInt(0, 10).toString();
  return out;
}

/** Codes and refresh tokens are stored only as keyed hashes, so a Redis dump leaks nothing usable. */
export function keyedHash(value: string, pepper: string): string {
  return createHmac("sha256", pepper).update(value).digest("hex");
}

/** Constant-time comparison: the time taken does not reveal how many characters matched. */
export function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}
