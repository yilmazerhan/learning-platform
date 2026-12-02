import { describe, expect, it } from "vitest";
import { safeRedirectPath } from "@/server/http/safe-redirect";

const BASE = "https://lms.corp.local";

describe("safeRedirectPath", () => {
  it("keeps ordinary same-origin paths with query and fragment", () => {
    expect(safeRedirectPath("/dashboard", BASE)).toBe("/dashboard");
    expect(safeRedirectPath("/courses/1?tab=2#top", BASE)).toBe(
      "/courses/1?tab=2#top",
    );
    expect(safeRedirectPath("/", BASE)).toBe("/");
  });

  it("falls back to / for missing or non-path input", () => {
    expect(safeRedirectPath(null, BASE)).toBe("/");
    expect(safeRedirectPath(undefined, BASE)).toBe("/");
    expect(safeRedirectPath("", BASE)).toBe("/");
    expect(safeRedirectPath("dashboard", BASE)).toBe("/");
    expect(safeRedirectPath("https://evil.example/x", BASE)).toBe("/");
    expect(safeRedirectPath("javascript:alert(1)", BASE)).toBe("/");
  });

  it("rejects protocol-relative and backslash/control-character host tricks", () => {
    for (const bad of [
      "//evil.example/x",
      "/\\evil.example/x",
      "/\\/evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "/\r/evil.example",
      "/\u0000/evil.example",
      "/ok\\..\\evil",
    ]) {
      expect(safeRedirectPath(bad, BASE), JSON.stringify(bad)).toBe("/");
    }
  });

  it("never returns anything that resolves off the base origin", () => {
    for (const input of [
      "/%5Cevil.example",
      "/%09/evil.example",
      "/a/../../evil.example",
      "/@evil.example",
      "/.evil.example",
    ]) {
      const out = safeRedirectPath(input, BASE);
      expect(new URL(out, BASE).origin, input).toBe(BASE);
      expect(out.startsWith("//")).toBe(false);
    }
  });

  it("is idempotent", () => {
    const once = safeRedirectPath("/a b/../c?x=1 2#h", BASE);
    expect(safeRedirectPath(once, BASE)).toBe(once);
  });
});
