// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { localizeServerMessage } from "@/i18n/server-localize";
import { SERVER_MESSAGES } from "@/i18n/server-messages";

const root = path.resolve(__dirname, "../..");

describe("localizeServerMessage", () => {
  it("matches exact texts in both locales", () => {
    expect(localizeServerMessage("Sign in to continue.", "tr")).toBe(
      "Devam etmek için giriş yapın.",
    );
    expect(localizeServerMessage("Sign in to continue.", "en")).toBe(
      "Sign in to continue.",
    );
    expect(localizeServerMessage("Deneme hakkınız bitti.", "en")).toBe(
      "You have no attempts left.",
    );
    expect(localizeServerMessage("Deneme hakkınız bitti.", "tr")).toBe(
      "Deneme hakkınız bitti.",
    );
  });

  it("matches patterns and substitutes captures in order", () => {
    const text =
      "Güvenlik durdurması: 40 aktif dizin kullanıcısından 30 tanesi dizin sonucunda yok. Filtreleri ve bağlantıyı kontrol edin; hiçbir şey değiştirilmedi.";
    expect(localizeServerMessage(text, "en")).toBe(
      "Safety stop: 30 of 40 active directory users are missing from the directory result. Check the filters and the connection; nothing was changed.",
    );
    expect(localizeServerMessage("Must be at least 12 characters.", "tr")).toBe(
      "En az 12 karakter olmalı.",
    );
    expect(localizeServerMessage('"Giriş" bölümünde ders yok.', "en")).toBe(
      'The section "Giriş" has no lessons.',
    );
  });

  it("does not let regex metacharacters in a key leak into matching", () => {
    expect(
      localizeServerMessage("Dosya çok büyük. Üst sınır 2 GB.", "en"),
    ).toBe("The file is too large. The limit is 2 GB.");
    expect(
      localizeServerMessage("Dosya çok büyük! Üst sınır 2 GB.", "en"),
    ).toBe("Dosya çok büyük! Üst sınır 2 GB.");
  });

  it("returns unknown text unchanged", () => {
    expect(localizeServerMessage("Bambaşka bir metin", "en")).toBe(
      "Bambaşka bir metin",
    );
    expect(localizeServerMessage("Something unknown", "tr")).toBe(
      "Something unknown",
    );
  });

  it("maps zod default messages", () => {
    expect(
      localizeServerMessage(
        "Invalid input: expected string, received undefined",
        "tr",
      ),
    ).toBe("Bu alan zorunludur.");
    expect(
      localizeServerMessage(
        "Too small: expected string to have >=8 characters",
        "tr",
      ),
    ).toBe("En az 8 karakter olmalı.");
    expect(localizeServerMessage("Invalid email address", "en")).toBe(
      "Enter a valid email address.",
    );
    expect(localizeServerMessage("Invalid input", "tr")).toBe(
      "Geçersiz değer.",
    );
  });

  it("has Turkish and English text, with the no invented placeholders, for every entry", () => {
    for (const [key, value] of Object.entries(SERVER_MESSAGES)) {
      expect(value.tr.trim(), key).not.toBe("");
      expect(value.en.trim(), key).not.toBe("");
      const holes = (s: string) =>
        [...s.matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort();
      // A translation may drop a placeholder but never invent one.
      for (const h of [...holes(value.tr), ...holes(value.en)])
        expect(holes(key), key).toContain(h);
    }
  });
});

/**
 * Static scan: every literal message thrown as `new <Name>Error("...")`, passed to `jsonError`, or
 * written as `message: "..."` in the server code must be in the catalogue.
 */
describe("server message catalogue coverage", () => {
  /** Errors whose text never reaches the UI (logs, startup, internal codes, permission keys). */
  const NOT_SHOWN = new Set([
    "Error",
    "ConfigError",
    "ForbiddenError",
    "SamlRejectedError",
    "PathEscapeError",
  ]);
  function walk(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return walk(p);
      return p.endsWith(".ts") ? [p] : [];
    });
  }

  function literalOf(node: ts.Node): string | null {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      return node.text;
    if (ts.isTemplateExpression(node)) {
      let i = 0;
      return (
        node.head.text +
        node.templateSpans.map((s) => `{${i++}}${s.literal.text}`).join("")
      );
    }
    return null;
  }

  function collect(): { where: string; text: string }[] {
    const found: { where: string; text: string }[] = [];
    const files = ["src/modules", "src/app/api"].flatMap((d) =>
      walk(path.join(root, d)),
    );
    for (const file of files) {
      if (file.endsWith("server/config.ts")) continue;
      const sf = ts.createSourceFile(
        file,
        readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      const add = (node: ts.Node, text: string | null) => {
        if (text === null || text === "") return;
        const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        found.push({
          where: `${path.relative(root, file)}:${line}`,
          text,
        });
      };
      const visit = (node: ts.Node) => {
        if (
          ts.isNewExpression(node) &&
          node.arguments?.[0] &&
          /Error$/.test(node.expression.getText()) &&
          !NOT_SHOWN.has(node.expression.getText())
        ) {
          add(node, literalOf(node.arguments[0]));
        }
        if (
          ts.isCallExpression(node) &&
          node.expression.getText() === "jsonError" &&
          node.arguments[2]
        ) {
          add(node, literalOf(node.arguments[2]));
        }
        if (
          ts.isPropertyAssignment(node) &&
          node.name.getText() === "message"
        ) {
          add(node, literalOf(node.initializer));
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    return found;
  }

  it("has a catalogue entry for every static message literal", () => {
    const missing = collect()
      .filter(({ text }) => !(text in SERVER_MESSAGES))
      .map(({ where, text }) => `${where}  ${JSON.stringify(text)}`);
    expect(missing).toEqual([]);
  });
});
