/**
 * Localises API message texts. The catalogue (`server-messages.ts`) is keyed by the exact text as it
 * appears in the code, so throw sites stay untouched; anything not in it passes through unchanged.
 */
import { DEFAULT_LOCALE, type Locale } from "./config";
import { SERVER_MESSAGES } from "./server-messages";

interface Pattern {
  regex: RegExp;
  value: Record<Locale, string>;
}

const PLACEHOLDER = /\{(\d+)\}/g;

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `Hello {0}, you have {1}` becomes an anchored regex with one capture per placeholder, in order. */
function compile(key: string): RegExp {
  const parts = key.split(/\{\d+\}/).map(escapeRegex);
  return new RegExp(`^${parts.join("([\\s\\S]+?)")}$`);
}

function fill(template: string, captures: string[]): string {
  return template.replace(PLACEHOLDER, (whole, index: string) => {
    const capture = captures[Number(index)];
    return capture === undefined ? whole : capture;
  });
}

const exact = new Map<string, Record<Locale, string>>();
const patterns: Pattern[] = [];
for (const [key, value] of Object.entries(SERVER_MESSAGES)) {
  if (/\{\d+\}/.test(key)) patterns.push({ regex: compile(key), value });
  else exact.set(key, value);
}

export function localizeServerMessage(
  text: string,
  locale: Locale = DEFAULT_LOCALE,
): string {
  const hit = exact.get(text);
  if (hit) return hit[locale];
  for (const pattern of patterns) {
    const match = pattern.regex.exec(text);
    if (match) return fill(pattern.value[locale], match.slice(1));
  }
  return text;
}
