#!/usr/bin/env bash
# SECURITY.md. Run locally (`npm run
# security-review`) before a release, or wire into CI once one exists
. Checks the mechanical parts of the threat table that
# can be checked mechanically; the rest of SECURITY.md §2's table is
# verified by the test suite itself (see IMPLEMENTATION_PLAN.md's Phase 25
# retrospective for the row-by-row mapping).

set -uo pipefail
FAILED=0

log() { echo "[security-review] $*"; }
fail() {
  echo "[security-review] FAIL: $*" >&2
  FAILED=1
}
pass() { echo "[security-review] OK: $*"; }

# ---- 1. .env is never tracked -----------------------------------------
if git ls-files --error-unmatch .env >/dev/null 2>&1; then
  fail ".env is tracked by git — it must never be committed."
else
  pass ".env is not tracked by git."
fi

# ---- 2. npm audit: no known high or critical advisory in what ships ---
if command -v npm >/dev/null 2>&1; then
  if npm audit --omit=dev --audit-level=high >/dev/null 2>&1; then
    pass "npm audit: no high or critical advisories in production dependencies."
  else
    fail "npm audit reports high/critical advisories in production dependencies (run: npm audit --omit=dev)."
  fi
fi

# ---- 3. dangerouslySetInnerHTML stays confined to the reviewed site ---
# The only place HTML from the database is rendered is the e-mail template
# preview in Administration (admin-authored, escaped variables). A new call
# site needs the same review before this list is updated.
KNOWN_DSI_FILES="src/app/(app)/admin/sections/email-templates-section.tsx"
ACTUAL_DSI_FILES=$(grep -rl "dangerouslySetInnerHTML={{" src/ --include="*.tsx" --include="*.ts" | sort)
if [ "$ACTUAL_DSI_FILES" = "$KNOWN_DSI_FILES" ]; then
  pass "dangerouslySetInnerHTML appears only in the reviewed component."
else
  fail "dangerouslySetInnerHTML call sites changed — review, then update this script:"
  diff <(echo "$KNOWN_DSI_FILES") <(echo "$ACTUAL_DSI_FILES") | sed 's/^/  /'
fi

# ---- 4. No CDN / external script sources in shipped HTML --------------
# SECURITY.md §1: "No update check, no telemetry, no font or script
# fetch." A cheap static check: no <script src="http bare grep across app
# source for a hardcoded external URL used as a script/style/font source.
if grep -rn 'src="https\?://' src/app src/components --include="*.tsx" 2>/dev/null | grep -vE "^\S+:.*//.*(placeholder|example)" | grep -q .; then
  fail "Found a hardcoded external src= URL — CLAUDE.md forbids CDN scripts/fonts."
  grep -rn 'src="https\?://' src/app src/components --include="*.tsx" 2>/dev/null | sed 's/^/  /'
else
  pass "No hardcoded external script/style/font sources found."
fi

echo
if [ "$FAILED" -eq 1 ]; then
  log "One or more checks failed — see above."
  exit 1
fi
log "All checks passed."
