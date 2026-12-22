import { generateCode, keyedHash, safeEqualHex } from "../src/common/crypto";
import { normaliseIdentifier } from "../src/common/identifier";
import { loadConfig } from "../src/config";

describe("crypto helpers", () => {
  it("generates numeric codes of the right length with a spread of digits", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const c = generateCode(6);
      expect(c).toMatch(/^\d{6}$/);
      for (const d of c) seen.add(d);
    }
    expect(seen.size).toBe(10);
  });

  it("compares hashes in constant time and rejects mismatches", () => {
    const a = keyedHash("123456", "p".repeat(32));
    expect(safeEqualHex(a, keyedHash("123456", "p".repeat(32)))).toBe(true);
    expect(safeEqualHex(a, keyedHash("123457", "p".repeat(32)))).toBe(false);
    expect(safeEqualHex(a, "abcd")).toBe(false);
  });
});

describe("identifier normalisation", () => {
  it.each([["08012345678"], ["+2348012345678"], ["2348012345678"], ["+234 801 234 5678"]])("%s", (raw) => {
    expect(normaliseIdentifier(raw)).toEqual({ kind: "phone", value: "+2348012345678" });
  });
  it("lower-cases emails and rejects junk", () => {
    expect(normaliseIdentifier(" Ada@Example.COM ").value).toBe("ada@example.com");
    expect(() => normaliseIdentifier("12")).toThrow();
  });
});

describe("config", () => {
  it("refuses to start in production without strong secrets", () => {
    expect(() => loadConfig({ NODE_ENV: "production" })).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ NODE_ENV: "production", JWT_SECRET: "x".repeat(32), OTP_PEPPER: "y".repeat(32), DEV_ECHO_OTP: "true" })).toThrow(/DEV_ECHO_OTP/);
  });
});
