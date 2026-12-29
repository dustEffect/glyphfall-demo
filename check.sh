#!/bin/bash
# Repo-wide check: runs the node:test suites of every demo that has one.
# Plain bash + node, no npm and no build step (repo contract). Runs every
# suite and exits non-zero if any of them fails.
set -u

cd "$(dirname "$0")"

# Resolve the pinned Node from .nvmrc; never hardcode a version here.
# If the pinned version is not installed, warn and fall back to the node
# on PATH: the suites are version-portable.
NODE=node
if [ -f .nvmrc ]; then
  ver="$(cat .nvmrc)"
  # shellcheck disable=SC2012  # nvm version dirs never contain spaces or newlines
  cand="$(ls -d "$HOME/.nvm/versions/node/v${ver}"* 2>/dev/null | sort -V | tail -1)"
  if [ -x "$cand/bin/node" ]; then
    NODE="$cand/bin/node"
  else
    echo "warning: node v${ver} (.nvmrc) not installed; using $(node --version) from PATH. Run: nvm install ${ver}" >&2
  fi
fi
echo "node: $("$NODE" --version)"

status=0

for tests in demos/*/tests; do
  [ -d "$tests" ] || continue
  demo="${tests%/tests}"
  echo "== $demo =="
  # Bare `node --test` is the reference form; the directory-argument form
  # hits an upstream regression on Node 22+ (demos/glyphfall/README.md).
  (cd "$demo" && "$NODE" --test) || status=1
done

exit $status
