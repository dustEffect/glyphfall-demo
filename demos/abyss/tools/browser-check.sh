#!/usr/bin/env bash
# Serve the run folder on a free 127.0.0.1 port, run headless Chrome against
# a page, print the JSON report (<pre id="probe"> or <pre id="demo-report">)
# extracted from the dumped DOM. Exit non-zero if Chrome fails or the DOM has
# no report. Usage: browser-check.sh <path-with-query> [budget-ms]
# Env: ABYSS_CDN_PROXY=<unpacked three@0.170.0 dir> enables offline CDN
# emulation (decision D16); without it the importmap CDN is used directly.
set -u

PATH_WITH_QUERY="${1:?usage: browser-check.sh <path-with-query> [budget-ms]}"
BUDGET="${2:-15000}"

# Run folder = the directory containing tools/, resolved from the script's
# own location so the check works from any cwd.
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
RUN_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

# All scratch state lives outside the repo and is removed on exit.
WORK_DIR="$(mktemp -d)"
PROFILE="$WORK_DIR/profile"
DOM="$WORK_DIR/dom.html"
ERRLOG="$WORK_DIR/chrome.err"
SERVERLOG="$WORK_DIR/server.log"
mkdir -p "$PROFILE"

SERVER_PID=""
PROXY_PID=""
cleanup() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  if [ -n "$PROXY_PID" ]; then
    kill "$PROXY_PID" 2>/dev/null || true
    wait "$PROXY_PID" 2>/dev/null || true
  fi
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

# Free port via the python3 socket trick.
PORT="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')"

# Optional offline CDN emulation (decision D16, docs/PREFLIGHT.md): when
# ABYSS_CDN_PROXY points at an unpacked three@0.170.0 tree, serve it in place
# of the importmap CDN so verification works with no external network. The
# demo and its importmap stay untouched.
# Optional ABYSS_SCREENSHOT=<png path> adds --screenshot (contract passo 2);
# the PNG must live outside the repo (shots are evidence, not deliverables).
EXTRA_ARGS=""
SHOT_ARGS=""
if [ -n "${ABYSS_SCREENSHOT:-}" ]; then
  SHOT_ARGS="--screenshot=$ABYSS_SCREENSHOT"
fi
if [ -n "${ABYSS_CDN_PROXY:-}" ]; then
  PROXY_PORT="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')"
  python3 "$SCRIPT_DIR/cdn-proxy.py" "$PROXY_PORT" "$ABYSS_CDN_PROXY" \
    >"$WORK_DIR/proxy.log" 2>&1 &
  PROXY_PID=$!
  EXTRA_ARGS="--proxy-server=http://127.0.0.1:$PROXY_PORT --proxy-bypass-list=127.0.0.1 --ignore-certificate-errors"
fi

python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$RUN_DIR" \
  >"$SERVERLOG" 2>&1 &
SERVER_PID=$!

# Wait for the server to accept connections (bounded).
i=0
while [ "$i" -lt 50 ]; do
  if curl -s -o /dev/null "http://127.0.0.1:$PORT/"; then
    break
  fi
  i=$((i + 1))
  sleep 0.1
done

# Browser discovery: first existing candidate wins (contract passo 1).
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
  for dir in "$HOME"/Library/Caches/ms-playwright/chromium-*/; do
    [ -d "$dir" ] || continue
    found="$(find "$dir" -type f \( -name Chromium -o -name chrome -o -name "Google Chrome for Testing" \) 2>/dev/null | head -1)"
    if [ -n "$found" ]; then
      CHROME="$found"
      break
    fi
  done
fi
if [ -z "$CHROME" ]; then
  CHROME="$(command -v google-chrome 2>/dev/null || command -v chromium 2>/dev/null || true)"
fi
if [ -z "$CHROME" ]; then
  echo "browser-check: no Chrome/Chromium binary found" >&2
  exit 1
fi

# Base command (contract passo 2). Chrome stderr carries harmless ERROR:
# lines, so judge by exit code and DOM content, never by stderr.
"$CHROME" --headless=new --user-data-dir="$PROFILE" --no-first-run \
  --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist \
  --window-size=1280,720 --virtual-time-budget="$BUDGET" \
  $EXTRA_ARGS $SHOT_ARGS \
  --dump-dom "http://127.0.0.1:$PORT/$PATH_WITH_QUERY" \
  >"$DOM" 2>"$ERRLOG"
CHROME_STATUS=$?

# --dump-dom returns the DOM only at the end of the virtual time budget.
REPORT="$(perl -0777 -ne 'print $1 if /<pre id="(?:probe|demo-report)">\s*(.*?)\s*<\/pre>/s' "$DOM")"

if [ "$CHROME_STATUS" -ne 0 ]; then
  echo "browser-check: chrome exited with status $CHROME_STATUS" >&2
  tail -5 "$ERRLOG" >&2
  exit 1
fi
if [ -z "$REPORT" ] || [ "$REPORT" = "PENDING" ]; then
  echo "browser-check: no report found in DOM" >&2
  exit 1
fi

printf '%s\n' "$REPORT"