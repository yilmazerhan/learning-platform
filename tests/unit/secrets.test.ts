import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "@/server/secrets";

describe("secrets", () => {
  it("round-trips a value", () => {
    const encrypted = encryptSecret("p@ssw0rd-ğüşiöç");
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(encrypted).not.toContain("p@ssw0rd");
    expect(decryptSecret(encrypted)).toBe("p@ssw0rd-ğüşiöç");
  });

  it("uses a fresh IV every time", () => {
    expect(encryptSecret("same")).not.toBe(encryptSecret("same"));
  });

  it("rejects tampered ciphertext", () => {
    const [v, iv, tag, data] = encryptSecret("secret").split(":");
    const flipped = data.slice(0, -2) + (data.endsWith("AA") ? "BB" : "AA");
    expect(() => decryptSecret([v, iv, tag, flipped].join(":"))).toThrow();
  });

  it("rejects an unknown format", () => {
    expect(() => decryptSecret("v9:a:b:c")).toThrow();
  });
});
