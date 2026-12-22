import { BadRequestException } from "@nestjs/common";

/**
 * One person, one key: "+2348012345678", "08012345678" and "2348012345678"
 * are the same phone. Normalising first stops duplicate accounts and stops
 * an attacker dodging per-identifier rate limits by changing the format.
 */
export function normaliseIdentifier(raw: string, defaultCountryCode = "234"): { kind: "phone" | "email"; value: string } {
  const v = raw.trim();
  if (v.includes("@")) {
    const email = v.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new BadRequestException("Invalid email");
    return { kind: "email", value: email };
  }
  let digits = v.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  else if (digits.startsWith("0")) digits = defaultCountryCode + digits.slice(1);
  if (!/^\d{8,15}$/.test(digits)) throw new BadRequestException("Invalid phone number");
  return { kind: "phone", value: `+${digits}` };
}
