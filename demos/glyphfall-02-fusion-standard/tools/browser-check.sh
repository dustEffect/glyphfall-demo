#!/bin/sh
set -eu

if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
  printf 'Usage: %s <URL-or-local-entry> [budget-ms]\n' "$0" >&2
  exit 2
fi

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
ENTRY=$1
BUDGET=${2:-15000}
case "$BUDGET" in
  ''|*[!0-9]*)
    printf 'Budget must be a positive number of milliseconds.\n' >&2
    exit 2
    ;;
esac
if [ "$BUDGET" -le 0 ]; then
  printf 'Budget must be a positive number of milliseconds.\n' >&2
  exit 2
fi

CHROME=${GLYPHFALL_BROWSER:-}
if [ -n "$CHROME" ] && [ ! -x "$CHROME" ]; then
  printf 'GLYPHFALL_BROWSER is not executable: %s\n' "$CHROME" >&2
  exit 2
fi
if [ -z "$CHROME" ]; then
  for candidate in \
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    "/Applications/Chromium.app/Contents/MacOS/Chromium" \
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \
    "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-mac/Chromium.app/Contents/MacOS/Chromium \
    "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium \
    "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-linux/chrome \
    "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-linux64/chrome
  do
    if [ -x "$candidate" ]; then
      CHROME=$candidate
      break
    fi
  done
fi
if [ -z "$CHROME" ]; then
  printf 'No supported Chrome, Chromium, or Edge browser was found.\n' >&2
  exit 1
fi

case "$ENTRY" in
  http://127.0.0.1:*|http://localhost:*)
    URL=$ENTRY
    ;;
  http://*|https://*)
    printf 'Only loopback URLs are allowed; use a local entry path or localhost URL.\n' >&2
    exit 2
    ;;
  /*)
    case "$ENTRY" in
      "$ROOT"/*) RELATIVE=${ENTRY#"$ROOT"/} ;;
      *)
        printf 'Local entry must be inside %s\n' "$ROOT" >&2
        exit 2
        ;;
    esac
    ;;
  *)
    case "/$ENTRY/" in
      */../*|*/./*)
        printf 'Local entry must not contain dot path segments.\n' >&2
        exit 2
        ;;
    esac
    RELATIVE=$ENTRY
    ;;
esac

PROFILE=
SERVER_PID=
cleanup() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  if [ -n "$PROFILE" ]; then
    rm -rf "$PROFILE"
  fi
}
trap cleanup EXIT HUP INT TERM

if [ -z "${URL:-}" ]; then
  PORT=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()')
  python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT" >/dev/null 2>&1 &
  SERVER_PID=$!
  URL="http://127.0.0.1:$PORT/$RELATIVE"
  ready=
  attempt=0
  while [ "$attempt" -lt 50 ]; do
    if curl --silent --fail "$URL" >/dev/null; then
      ready=yes
      break
    fi
    attempt=$((attempt + 1))
    sleep 0.1
  done
  if [ -z "$ready" ]; then
    printf 'Local HTTP server did not become ready.\n' >&2
    exit 1
  fi
fi

run_browser() {
  browser=$1
  PROFILE=$(mktemp -d "${TMPDIR:-/tmp}/glyphfall-chrome-profile.XXXXXX")
  if node "$ROOT/tools/browser-check.mjs" "$browser" "$PROFILE" "$BUDGET" "$URL" \
    "${GLYPHFALL_NO_SWIFTSHADER:-0}"
  then
    rm -rf "$PROFILE"
    PROFILE=
    return 0
  else
    status=$?
    rm -rf "$PROFILE"
    PROFILE=
    return "$status"
  fi
}

if run_browser "$CHROME"; then
  exit 0
else
  first_failure=$?
fi
if [ -z "${GLYPHFALL_BROWSER:-}" ]; then
  for browser in \
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    "/Applications/Chromium.app/Contents/MacOS/Chromium" \
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \
    "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-mac/Chromium.app/Contents/MacOS/Chromium \
    "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium \
    "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-linux/chrome \
    "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-linux64/chrome
  do
    if [ -x "$browser" ] && [ "$browser" != "$CHROME" ]; then
      if run_browser "$browser"; then
        exit 0
      fi
    fi
  done
  for browser in \
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    "/Applications/Chromium.app/Contents/MacOS/Chromium" \
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \
    "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-mac/Chromium.app/Contents/MacOS/Chromium \
    "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium \
    "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-linux/chrome \
    "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-linux64/chrome
  do
    if [ -x "$browser" ]; then
      if GLYPHFALL_NO_SWIFTSHADER=1 run_browser "$browser"; then
        exit 0
      fi
    fi
  done
fi
exit "$first_failure"
