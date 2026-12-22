#!/usr/bin/env bash
# =============================================================================
# Starts a temporary Supabase in Docker for the browser tests: database,
# sign-in, API and file storage, built from supabase/config.toml and every file
# in supabase/migrations/. It is empty at the start and touches no real project.
#
# Used by CI (.github/workflows/ci.yml). On your own machine (needs Docker):
#   scripts/start-test-supabase.sh .env.test-supabase
#   set -a; . ./.env.test-supabase; set +a; npm run test:e2e
#   npx supabase@<version below> stop --no-backup
# Usage: scripts/start-test-supabase.sh FILE   (adds the E2E_SUPABASE_* lines to FILE)
# =============================================================================
set -euo pipefail
OUT="${1:?Usage: scripts/start-test-supabase.sh FILE}"
export SUPABASE_TELEMETRY_DISABLED=1
supabase() { npx --yes supabase@3.7.0 "$@"; }

# Only what the tests use. The start-up summary lists keys: keep it out of the log.
log="$(mktemp)"
if ! supabase start -x studio,realtime,edge-runtime,logflare,vector,postgres-meta,mailpit,supavisor,imgproxy >"$log" 2>&1; then
  tail -60 "$log" >&2
  exit 1
fi
echo "$(grep -c "^Applying migration" "$log" || true) migrations applied."

keys="$(supabase status -o env 2>/dev/null)"
value() { sed -n "s/^$1=\"\{0,1\}\([^\"]*\)\"\{0,1\}\$/\1/p" <<<"$keys"; }
url="$(value API_URL)"; key="$(value PUBLISHABLE_KEY)"; secret="$(value SECRET_KEY)"
if [ -z "$url" ] || [ -z "$key" ] || [ -z "$secret" ]; then echo "Supabase started, but its address or keys are missing." >&2; exit 1; fi
printf 'E2E_SUPABASE_URL=%s\nE2E_SUPABASE_KEY=%s\nE2E_SUPABASE_SECRET_KEY=%s\n' "$url" "$key" "$secret" >>"$OUT"
echo "Temporary Supabase ready at $url."
