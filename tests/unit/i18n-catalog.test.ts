// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { catalog } from "@/i18n/catalog.generated";
import { LOCALES } from "@/i18n/config";

const root = path.resolve(__dirname, "../..");

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.set(key, v);
    else for (const [ck, cv] of flatten(v, key)) out.set(ck, cv);
  }
  return out;
}

const flat = {
  tr: flatten(catalog.tr as unknown as Tree),
  en: flatten(catalog.en as unknown as Tree),
};

/** ICU argument names used in a message: `{name}`, `{count, plural, ...}`, and rich tags `<b>`. */
function placeholders(message: string): string[] {
  const names = new Set<string>();
  for (const m of message.matchAll(/\{\s*([a-zA-Z0-9_]+)\s*[,}]/g))
    names.add(m[1]);
  for (const m of message.matchAll(/<([a-zA-Z0-9]+)>/g)) names.add(`<${m[1]}>`);
  return [...names].sort();
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

describe("message catalogue", () => {
  it("bundles every file under messages/ (run `npm run i18n:build` if this fails)", () => {
    for (const locale of LOCALES) {
      const files = readdirSync(path.join(root, "messages", locale))
        .filter((f) => f.endsWith(".json"))
        .map((f) => f.slice(0, -5))
        .sort();
      expect(Object.keys(catalog[locale]).sort()).toEqual(files);
    }
  });

  it("has exactly the same keys in Turkish and English", () => {
    const tr = [...flat.tr.keys()].sort();
    const en = [...flat.en.keys()].sort();
    expect(en.filter((k) => !flat.tr.has(k))).toEqual([]);
    expect(tr.filter((k) => !flat.en.has(k))).toEqual([]);
  });

  it("has no empty message, and the same placeholders in both languages", () => {
    const problems: string[] = [];
    for (const [key, tr] of flat.tr) {
      const en = flat.en.get(key);
      if (!tr.trim() || !en?.trim()) problems.push(`${key}: empty`);
      else if (placeholders(tr).join() !== placeholders(en).join())
        problems.push(`${key}: placeholders differ`);
    }
    expect(problems).toEqual([]);
  });

  it("defines every key the code asks for with a literal", () => {
    const missing: string[] = [];
    const files = walk(path.join(root, "src")).filter((f) =>
      /\.(ts|tsx)$/.test(f),
    );
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      const translators = new Map<string, string>();
      for (const m of source.matchAll(
        /const\s+(\w+)\s*=\s*(?:await\s+)?(?:useTranslations|getTranslations)\(\s*"([^"]+)"\s*\)/g,
      ))
        translators.set(m[1], m[2]);
      for (const [name, ns] of translators) {
        const call = new RegExp(
          `\\b${name}(?:\\.(?:rich|raw|markup|has))?\\(\\s*"([^"]+)"`,
          "g",
        );
        for (const m of source.matchAll(call)) {
          const key = `${ns}.${m[1]}`;
          // A key with plural/select forms is stored as one message; sub-keys are not separate entries.
          if (!flat.tr.has(key))
            missing.push(`${path.relative(root, file)}: ${key}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
