"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ApiError, getJson } from "@/lib/api-client";

export interface UserOption {
  id: string;
  displayName: string;
  email: string;
}

/**
 * Shared user search-and-select, used wherever an admin form needs to pick
 * a single user by name or email (department manager, group member) rather
 * than type a raw id — UI_UX_SPEC.md §6 doesn't mandate a specific widget
 * here, so this is the one simple building block both sections reuse.
 */
export function UserPicker({
  onSelect,
  placeholder,
  searchUrl = (q) => `/api/v1/users?q=${encodeURIComponent(q)}&pageSize=8`,
}: {
  onSelect: (user: UserOption) => void;
  placeholder?: string;
  /** Where to search. Defaults to the admin user list; the course builder passes the people search its callers may use. */
  searchUrl?: (query: string) => string;
}) {
  const t = useTranslations("adminShell");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<UserOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);

  async function search() {
    if (!query.trim()) {
      setResults(null);
      return;
    }
    setSearching(true);
    setError(null);
    try {
      const data = await getJson<UserOption[]>(searchUrl(query.trim()));
      setResults(data);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : t("userPicker.searchFailed"),
      );
    } finally {
      setSearching(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              search();
            }
          }}
          placeholder={placeholder ?? t("userPicker.placeholder")}
          aria-label={t("userPicker.ariaLabel")}
        />
        <Button
          type="button"
          variant="outline"
          onClick={search}
          disabled={searching}
        >
          {t("userPicker.search")}
        </Button>
      </div>
      {error && <p className="text-destructive text-sm">{error}</p>}
      {results &&
        (results.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t("userPicker.noResults")}
          </p>
        ) : (
          <ul className="divide-y rounded-md border">
            {results.map((u) => (
              <li key={u.id}>
                <button
                  type="button"
                  className="hover:bg-muted flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm"
                  onClick={() => {
                    onSelect(u);
                    setResults(null);
                    setQuery("");
                  }}
                >
                  <span>{u.displayName}</span>
                  <span className="text-muted-foreground truncate">
                    {u.email}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}
