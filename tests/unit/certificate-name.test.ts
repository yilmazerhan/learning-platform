import { describe, expect, it } from "vitest";
import { capitalizeName } from "@/modules/certificates/render";

describe("capitalizeName", () => {
  it("upper-cases the first letter of every word", () => {
    expect(capitalizeName("ali veli")).toBe("Ali Veli");
    expect(capitalizeName("  ayşe   yılmaz ")).toBe("Ayşe   Yılmaz");
  });

  it("follows Turkish rules for i and ı", () => {
    expect(capitalizeName("ismail ışık")).toBe("İsmail Işık");
    expect(capitalizeName("şule çelik özkan")).toBe("Şule Çelik Özkan");
  });

  it("handles hyphens and apostrophes, and leaves the rest of a word alone", () => {
    expect(capitalizeName("ayşe-nur o'neil")).toBe("Ayşe-Nur O'Neil");
    expect(capitalizeName("mcDonald DE LA cruz")).toBe("McDonald DE LA Cruz");
  });

  it("copes with empty input", () => {
    expect(capitalizeName("")).toBe("");
  });
});
