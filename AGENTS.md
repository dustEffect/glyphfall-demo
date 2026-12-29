## Agent skills

### Issue tracker

Issues and specs live as markdown files under `.scratch/<feature>/` in this repo. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage labels, each string equal to its role name. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Orchestration

The orchestration plan is opt-in. When the owner says "orchestrate", in any
language, read `~/projects/scripts/orchestration/PLAN.md` first: you are its
main session. Any other request is ordinary work in this session, including
`grill-with-docs`, `to-spec`, `to-tickets`, `implement` and `implement-spec`.
An agent launched with a brief follows its role file instead.

## Node

`check.sh` runs on the Node pinned in `.nvmrc` itself. For any other node
command, activate the pinned version inside the same command as the work,
because each shell call starts fresh:

```bash
source ~/.nvm/nvm.sh && nvm use && <node command>
```

The command runs only once nvm prints `Now using node vX` matching `.nvmrc`.

## Check command

From the repo root, `./check.sh` runs the `node:test` suites of every demo
that has one (today: `demos/glyphfall`, 168 tests) and exits non-zero if any
fails. It is plain bash + node, no npm and no build step. The per-demo browser
preflight is separate: `demos/<name>/tools/browser-check.sh <path>`.
