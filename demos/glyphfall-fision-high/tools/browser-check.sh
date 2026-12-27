#!/usr/bin/env bash
# Headless browser check: serves this run folder on 127.0.0.1, loads one page in headless Chrome
# and prints the JSON from pre#probe or pre#demo-report; exits non-zero if the browser or the report fails.
#
# Usage: bash tools/browser-check.sh <path-with-query> [virtual-time-budget-ms|none]
# Env overrides (used by the preflight fallbacks, see docs/PREFLIGHT.md):
#   CHROME       browser binary (default: first found from the contract list)
#   GPU_FLAGS    rendering flags (default: empty, i.e. the platform GPU; the contract base used
#                "--use-angle=swiftshader --enable-unsafe-swiftshader", which made the CDN import flaky here)
#   EXTRA_FLAGS  appended flags, e.g. --no-sandbox (only ever for 127.0.0.1 pages)
#   KEEP_PNG     if set, also writes a screenshot to this path (keep it outside the repo)
set -euo pipefail

readonly DEFAULT_BUDGET_MS=15000
readonly SERVER_WAIT_TRIES=50
readonly SERVER_WAIT_STEP_S=0.1
readonly WATCHDOG_S=120
# A cold-start local module load failure gets one retry (see the loop at the end).
readonly MAX_ATTEMPTS=2
readonly FLAKY_LOAD_PATTERN="Failed to fetch dynamically imported module"
# Fallback (2) of C:85 is the default: with SwiftShader the CDN import failed in 2 to 4 of 6 runs.
readonly DEFAULT_GPU_FLAGS=""

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$(dirname "$SCRIPT_DIR")"
PAGE="${1:?usage: browser-check.sh <path-with-query> [budget-ms|none]}"
BUDGET="${2:-$DEFAULT_BUDGET_MS}"

# Returns the first browser of the contract list (C:78) that exists.
find_browser() {
  local candidate
  for candidate in \
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    "/Applications/Chromium.app/Contents/MacOS/Chromium" \
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \
    "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-mac*/Chromium.app/Contents/MacOS/Chromium \
    "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-mac*/Google\ Chrome\ for\ Testing.app/Contents/MacOS/Google\ Chrome\ for\ Testing \
    "$(command -v google-chrome || true)" "$(command -v chromium || true)"; do
    if [[ -n "$candidate" && -x "$candidate" ]]; then echo "$candidate"; return 0; fi
  done
  return 1
}

# Asks the OS for a free port instead of guessing one.
find_free_port() {
  python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])'
}

CHROME="${CHROME:-$(find_browser || true)}"
if [[ -z "$CHROME" || ! -x "$CHROME" ]]; then echo "browser-check: no browser found" >&2; exit 2; fi
GPU_FLAGS="${GPU_FLAGS-$DEFAULT_GPU_FLAGS}"
EXTRA_FLAGS="${EXTRA_FLAGS:-}"

# Everything temporary lives outside the repo; the trap kills the server and cleans up on any exit.
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/browser-check.XXXXXX")"
PROFILE="$WORK_DIR/profile"
DOM="$WORK_DIR/dom.html"
ERR="$WORK_DIR/chrome.err"
SERVER_PID=""
cleanup() {
  if [[ -n "$SERVER_PID" ]]; then kill "$SERVER_PID" 2>/dev/null || true; wait "$SERVER_PID" 2>/dev/null || true; fi
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT
mkdir -p "$PROFILE"

PORT="$(find_free_port)"
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$RUN_DIR" >"$WORK_DIR/server.log" 2>&1 &
SERVER_PID=$!
for ((try = 0; try < SERVER_WAIT_TRIES; try++)); do
  curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break
  sleep "$SERVER_WAIT_STEP_S"
done

BUDGET_FLAG=()
if [[ "$BUDGET" != "none" ]]; then BUDGET_FLAG=(--virtual-time-budget="$BUDGET"); fi
SHOT_FLAG=()
if [[ -n "${KEEP_PNG:-}" ]]; then SHOT_FLAG=(--screenshot="$KEEP_PNG"); fi
# shellcheck disable=SC2206 # flag strings are split on purpose
FLAGS=(--headless=new --user-data-dir="$PROFILE" --no-first-run $GPU_FLAGS --ignore-gpu-blocklist
  --window-size=1280,720 ${BUDGET_FLAG[@]+"${BUDGET_FLAG[@]}"} ${SHOT_FLAG[@]+"${SHOT_FLAG[@]}"} $EXTRA_FLAGS)
URL="http://127.0.0.1:$PORT/$PAGE"
echo "browser-check: $CHROME ${FLAGS[*]} --dump-dom $URL" >&2

# One headless run with a fresh profile: prints the report and returns 0, or returns 3 (browser
# failed) or 4 (report missing from the DOM).
run_browser_once() {
  rm -rf "$PROFILE" && mkdir -p "$PROFILE"
  # macOS has no `timeout` (C:82a), so a background watchdog kills a hung browser.
  "$CHROME" "${FLAGS[@]}" --dump-dom "$URL" >"$DOM" 2>"$ERR" &
  CHROME_PID=$!
  # The watchdog kills its own sleep on TERM and drops stdio, so a caller's pipe does not stay open after we exit.
  (
    trap 'kill "$SLEEP_PID" 2>/dev/null; exit 0' TERM
    sleep "$WATCHDOG_S" & SLEEP_PID=$!
    wait "$SLEEP_PID"
    kill "$CHROME_PID" 2>/dev/null
  ) >/dev/null 2>&1 &
  WATCHDOG_PID=$!
  CHROME_STATUS=0
  wait "$CHROME_PID" || CHROME_STATUS=$?
  kill "$WATCHDOG_PID" 2>/dev/null || true
  wait "$WATCHDOG_PID" 2>/dev/null || true

  if [[ "$CHROME_STATUS" -ne 0 ]]; then
    echo "browser-check: browser exited with $CHROME_STATUS; stderr tail:" >&2
    tail -n 20 "$ERR" >&2
    return 3
  fi

  # Judge by the DOM, not stderr (C:82c): the page must have written its own report.
  python3 - "$DOM" <<'PY' || return 4
import html, re, sys
dom = open(sys.argv[1], encoding="utf-8", errors="replace").read()
match = re.search(r'<pre id="(?:probe|demo-report)"[^>]*>(.*?)</pre>', dom, re.S)
body = html.unescape(match.group(1)).strip() if match else ""
if body in ("", "{}"):
    sys.stderr.write("browser-check: report missing from DOM\n")
    sys.exit(4)
print(body)
PY
}

# Now and then Chrome fails to fetch a module from the local server on a cold start ("Failed to
# fetch dynamically imported module"), so the page reports that or nothing at all. That is the
# browser, not the page under test: retry once. A browser crash (3) is not retried.
REPORT="$WORK_DIR/report.json"
for ((attempt = 1; ; attempt++)); do
  STATUS=0
  run_browser_once >"$REPORT" || STATUS=$?
  if [[ "$STATUS" -eq 3 || "$attempt" -ge "$MAX_ATTEMPTS" ]]; then break; fi
  if [[ "$STATUS" -eq 0 ]] && ! grep -q "$FLAKY_LOAD_PATTERN" "$REPORT"; then break; fi
  echo "browser-check: report missing or a local module failed to load; retrying once" >&2
done
cat "$REPORT"
exit "$STATUS"
