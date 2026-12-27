#!/bin/bash
# Headless browser preflight for the Glyphfall run: serves the run folder on
# 127.0.0.1, runs headless Chrome on the given path, prints the JSON report
# from <pre id="probe"> or <pre id="demo-report">, and exits non-zero when
# the browser fails or the DOM has no report.
# Usage: tools/browser-check.sh <path-with-query> [budget-ms]
set -u

RUN_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TARGET="${1:-}"
if [ -z "$TARGET" ]; then
  echo "usage: $0 <path-with-query> [budget-ms]" >&2
  exit 2
fi
TARGET="${TARGET#/}"
BUDGET_MS="${2:-15000}"

# Contract step 1: first browser that exists, in contract order.
CHROME=""
for candidate in \
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  "/Applications/Chromium.app/Contents/MacOS/Chromium" \
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"; do
  if [ -x "$candidate" ]; then
    CHROME="$candidate"
    break
  fi
done
if [ -z "$CHROME" ]; then
  for candidate in "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-mac*/*.app/Contents/MacOS/*; do
    if [ -x "$candidate" ]; then
      CHROME="$candidate"
      break
    fi
  done
fi
if [ -z "$CHROME" ]; then
  CHROME="$(command -v google-chrome || command -v chromium || true)"
fi
if [ -z "$CHROME" ]; then
  echo "browser-check: no browser found (contract step 1 list exhausted)" >&2
  exit 1
fi

PORT="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')"

python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$RUN_DIR" >/dev/null 2>&1 &
SERVER_PID=$!

# The server dies with this script, whatever the exit path.
cleanup() { kill "$SERVER_PID" 2>/dev/null; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Wait until the server answers (bounded poll, never a blind sleep).
server_up=0
for _ in $(seq 1 25); do
  if curl -s -o /dev/null "http://127.0.0.1:$PORT/"; then
    server_up=1
    break
  fi
  sleep 0.2
done
if [ "$server_up" -ne 1 ]; then
  echo "browser-check: server did not start on port $PORT" >&2
  exit 1
fi

# Temporary profile and output files, all outside the repository.
PROFILE="$(mktemp -d)"
DOM="$(mktemp)"
ERR="$(mktemp)"

# Contract step 2, base command verbatim ($BUDGET_MS defaults to 15000).
"$CHROME" --headless=new --user-data-dir="$PROFILE" --no-first-run --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist --window-size=1280,720 --virtual-time-budget="$BUDGET_MS" --dump-dom "http://127.0.0.1:$PORT/$TARGET" > "$DOM" 2> "$ERR"
CHROME_EXIT=$?

# Contract trap (c): judge by exit code and DOM content, never by Chrome
# stderr, which carries harmless ERROR lines on macOS.
if [ "$CHROME_EXIT" -ne 0 ]; then
  echo "browser-check: chrome exited $CHROME_EXIT (dom: $DOM, stderr: $ERR)" >&2
  exit 1
fi

# Print the JSON report from <pre id="probe"> (preflight) or
# <pre id="demo-report"> (demo with ?debug=1); fail when it is missing.
python3 - "$DOM" <<'PY'
import html
import re
import sys

with open(sys.argv[1], encoding="utf-8", errors="replace") as dom_file:
    dom = dom_file.read()
match = re.search(r'<pre[^>]*\bid="(?:probe|demo-report)"[^>]*>(.*?)</pre>', dom, re.S)
if match is None:
    sys.exit(1)
body = html.unescape(match.group(1)).strip()
if not body:
    sys.exit(1)
print(body)
PY
REPORT_EXIT=$?

if [ "$REPORT_EXIT" -ne 0 ]; then
  echo "browser-check: DOM has no JSON report in <pre id=probe|demo-report> (dom: $DOM, stderr: $ERR)" >&2
  exit 1
fi

exit 0