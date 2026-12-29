import { describe, expect, it } from "vitest";
import { fold, matchesQuery } from "@/lib/search";

describe("table search matching", () => {
  it("ignores case and Turkish accents, including dotted and dotless i", () => {
    expect(fold("ÖZDEMİR Şükrü Işık ığ")).toBe("ozdemir sukru isik ig");
    expect(matchesQuery("Hilal Özdemir", "ozdemir")).toBe(true);
    expect(matchesQuery("İstanbul Ofisi", "istanbul")).toBe(true);
    expect(matchesQuery("Işıklı", "isikli")).toBe(true);
  });

  it("needs every word, in any order, and treats an empty query as a match", () => {
    expect(
      matchesQuery("Zeynep Yıldıran zeynep@x.com", "yildiran zeynep"),
    ).toBe(true);
    expect(matchesQuery("Zeynep Yıldıran", "zeynep ozdemir")).toBe(false);
    expect(matchesQuery("anything", "   ")).toBe(true);
  });
});
