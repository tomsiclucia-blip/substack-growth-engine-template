#!/usr/bin/env bash
# Blocks any REAL (token-spending) pipeline trigger. Only test runs are allowed:
#   - gh workflow run ... -f dry_run=true
#   - node run-pipeline.js --dry-run
#   - FAKE_CLAUDE=1 node run-pipeline.js
# A real run must be triggered by the operator, never by an AI assistant.
# Reads the PreToolUse hook payload on stdin; exits 2 to deny.

input=$(cat)
cmd=$(printf '%s' "$input" | python3 -c "import sys,json; print(json.load(sys.stdin).get('tool_input',{}).get('command',''))" 2>/dev/null)

# Normalize for matching
lc=$(printf '%s' "$cmd" | tr '[:upper:]' '[:lower:]')

is_safe() {
  printf '%s' "$lc" | grep -q -- '--dry-run' && return 0
  printf '%s' "$lc" | grep -q 'fake_claude=1' && return 0
  printf '%s' "$lc" | grep -q 'dry_run=true' && return 0
  return 1
}

# Trigger patterns that spend tokens / push for real.
# Match EXECUTION, not mentions — a read-only grep/cat/wc that merely contains
# the filename must pass. So require `node ... run-pipeline.js` for the script,
# and an HTTP verb (curl/POST) for the pipeline endpoints.
hits_pipeline() {
  printf '%s' "$lc" | grep -Eq 'gh workflow run|gh run rerun' && return 0
  printf '%s' "$lc" | grep -Eq 'node([^&|;]*)run-pipeline\.js' && return 0
  printf '%s' "$lc" | grep -Eq '(curl|wget|http)([^&|;]*)(/api/pipeline/run|push-to-scheduler)' && return 0
  return 1
}

if hits_pipeline; then
  if ! is_safe; then
    echo "BLOCKED: Claude must never trigger a real pipeline run (it spends tokens / pushes notes). Only the operator triggers real runs. Allowed: --dry-run, FAKE_CLAUDE=1, or dry_run=true. If a real run is genuinely needed, ask the operator to run it themselves." >&2
    exit 2
  fi
fi

exit 0
