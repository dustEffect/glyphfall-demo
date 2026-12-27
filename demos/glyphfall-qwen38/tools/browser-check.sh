#!/bin/bash
# Headless browser check for the run folder this script lives in.
# Usage: tools/browser-check.sh <path-with-query> [budget-ms]
# Serves the run folder on 127.0.0.1 and runs the headless command from
# demo-prompts/contract.txt for each browser in contract step 1 order,
# trying per browser: base flags, then without the SwiftShader flags,
# then base flags with a 30000 ms budget (contract step 5 fallbacks 2
# and 3). Stops at the first passing report, prints the JSON from
# <pre id="probe"> or <pre id="demo-report">, and exits non-zero on
# failure or a missing report. Judgement is by exit code plus DOM,
# never by browser stderr. No timeout (macOS).
set -u

if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
  echo "usage: $0 <path-with-query> [budget-ms]" >&2
  exit 2
fi

URL_PATH="$1"
BUDGET="${2:-15000}"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
RUN_DIR="$(dirname "$SCRIPT_DIR")"

# Resolve the file part: accept "tools/probe.html?..." and "probe.html?..."
# from the run folder.
PATH_PART="${URL_PATH%%\?*}"
if [ "$URL_PATH" != "$PATH_PART" ]; then
  QUERY_PART="?${URL_PATH#*\?}"
else
  QUERY_PART=""
fi
if [ -f "$RUN_DIR/$PATH_PART" ]; then
  :
elif [ -f "$RUN_DIR/tools/$PATH_PART" ]; then
  URL_PATH="tools/$PATH_PART$QUERY_PART"
  PATH_PART="tools/$PATH_PART"
else
  echo "browser-check: file not found in run folder: $PATH_PART" >&2
  exit 1
fi

# Browsers in contract step 1 order; only existing executables are kept.
BROWSERS=()
add_browser() {
  local existing
  if [ -x "$1" ] && [ "${#BROWSERS[@]}" -gt 0 ]; then
    for existing in "${BROWSERS[@]}"; do
      if [ "$existing" = "$1" ]; then
        return 0
      fi
    done
  fi
  if [ -x "$1" ]; then
    BROWSERS+=("$1")
  fi
}
add_browser "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
add_browser "/Applications/Chromium.app/Contents/MacOS/Chromium"
add_browser "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"

dir=""
for dir in "$HOME"/Library/Caches/ms-playwright/chromium-*/; do
  [ -d "$dir" ] || continue
  add_browser "${dir}chrome-mac-x64/chrome"
  add_browser "${dir}chrome-mac-arm64/chrome"
  add_browser "${dir}chrome-mac/chrome"
  add_browser "${dir}chrome-linux/chrome"
  add_browser "${dir}chrome-linux64/chrome"
  found="$(find "$dir" -maxdepth 6 -type f \( -name chrome -o -name chromium -o -name "Google Chrome for Testing" \) -perm -111 2>/dev/null | head -n 1)"
  if [ -n "$found" ]; then
    add_browser "$found"
  fi
done

path_candidate=""
for path_candidate in google-chrome chromium chromium-browser google-chrome-stable; do
  resolved="$(command -v "$path_candidate" 2>/dev/null || true)"
  if [ -n "$resolved" ]; then
    add_browser "$resolved"
  fi
done

if [ "${#BROWSERS[@]}" -eq 0 ]; then
  echo "browser-check: no browser found (see demo-prompts/contract.txt step 1)" >&2
  exit 1
fi

PORT="$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')" || exit 1
WORK_DIR="$(mktemp -d)"
SERVER_PID=""

cleanup() {
  if [ -n "${SERVER_PID:-}" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$RUN_DIR" >/dev/null 2>&1 &
SERVER_PID=$!

# Wait until the server answers for the requested file.
attempt=0
while [ "$attempt" -lt 25 ]; do
  if curl -s -o /dev/null "http://127.0.0.1:$PORT/$PATH_PART"; then
    break
  fi
  attempt=$((attempt + 1))
  sleep 0.2
done
if ! curl -s -o /dev/null "http://127.0.0.1:$PORT/$PATH_PART"; then
  echo "browser-check: local server did not start on port $PORT" >&2
  exit 1
fi

extract_report() {
  python3 - "$1" "$2" <<'PYEOF'
import html
import re
import sys

with open(sys.argv[1], encoding="utf-8", errors="replace") as handle:
    dom = handle.read()
match = re.search(r'<pre id="(?:probe|demo-report)"[^>]*>(.*?)</pre>', dom, re.DOTALL)
if not match:
    sys.exit(1)
text = html.unescape(match.group(1)).strip()
if not text:
    sys.exit(1)
with open(sys.argv[2], "w", encoding="utf-8") as handle:
    handle.write(text)
PYEOF
}

validate_report() {
  python3 - "$1" <<'PYEOF'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    data = json.load(handle)

if "webgl2" in data:
    # Probe report: the page computes ok from every required check.
    if data.get("ok") is not True:
        sys.exit(1)
elif "ready" in data:
    # Demo report: ready, and no recorded console or GLSL errors if present.
    if data.get("ready") is not True:
        sys.exit(1)
    if data.get("consoleErrors") not in (None, []):
        sys.exit(1)
    if data.get("glslErrors") not in (None, []):
        sys.exit(1)
else:
    sys.exit(1)
PYEOF
}

browser=""
for browser in "${BROWSERS[@]}"; do
  # Variant: "base" (SwiftShader flags, $BUDGET), "no-swiftshader"
  # (flags removed, $BUDGET), "base-30000" (SwiftShader flags, 30000).
  for variant in base no-swiftshader base-30000; do
    PROFILE="$WORK_DIR/profile"
    DOM="$WORK_DIR/dom.html"
    ERR="$WORK_DIR/err.log"
    REPORT="$WORK_DIR/report.json"
    rm -rf "$PROFILE" "$DOM" "$ERR" "$REPORT"
    mkdir -p "$PROFILE"

    case "$variant" in
      no-swiftshader)
        "$browser" --headless=new --user-data-dir="$PROFILE" --no-first-run \
          --ignore-gpu-blocklist --window-size=1280,720 \
          --virtual-time-budget="$BUDGET" \
          --dump-dom "http://127.0.0.1:$PORT/$URL_PATH" > "$DOM" 2> "$ERR"
        ;;
      base-30000)
        "$browser" --headless=new --user-data-dir="$PROFILE" --no-first-run \
          --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist \
          --window-size=1280,720 --virtual-time-budget=30000 \
          --dump-dom "http://127.0.0.1:$PORT/$URL_PATH" > "$DOM" 2> "$ERR"
        ;;
      *)
        "$browser" --headless=new --user-data-dir="$PROFILE" --no-first-run \
          --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist \
          --window-size=1280,720 --virtual-time-budget="$BUDGET" \
          --dump-dom "http://127.0.0.1:$PORT/$URL_PATH" > "$DOM" 2> "$ERR"
        ;;
    esac
    chrome_exit=$?

    if extract_report "$DOM" "$REPORT" && [ "$chrome_exit" -eq 0 ] && validate_report "$REPORT"; then
      echo "browser-check: passed with $browser ($variant)" >&2
      cat "$REPORT"
      exit 0
    fi

    echo "browser-check: attempt failed with $browser ($variant, browser exit $chrome_exit)" >&2
    if [ -s "$REPORT" ]; then
      cp "$REPORT" "$WORK_DIR/last-report.json"
    fi
  done
done

if [ -f "$WORK_DIR/last-report.json" ]; then
  cat "$WORK_DIR/last-report.json"
fi
echo "browser-check: all browser attempts failed" >&2
exit 1
