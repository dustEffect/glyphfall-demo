#!/bin/bash
# Repo-wide check: runs the node:test suites of every demo that has one.
# Plain bash + node, no npm and no build step (repo contract). Runs every
# suite and exits non-zero if any of them fails.
set -u

cd "$(dirname "$0")"
status=0

for tests in demos/*/tests; do
  [ -d "$tests" ] || continue
  demo="${tests%/tests}"
  echo "== $demo =="
  # Bare `node --test` is the reference form; the directory-argument form
  # hits an upstream regression on Node 22+ (demos/glyphfall/README.md).
  (cd "$demo" && node --test) || status=1
done

exit $status
