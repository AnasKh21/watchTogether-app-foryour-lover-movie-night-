# Our Cinema: project rules

- Work goes through `feature/*` or `fix/*` branches, merged into `main` with `--no-ff`. Commits never credit Claude (no Co-Authored-By, no "Generated with" lines).
- **Before ending any work loop or reporting work as done, run the `qa-tester` agent** (`.claude/agents/qa-tester.md`): `make check` + `npm run e2e`. Report its result; don't claim done on a failure.
- Use `/test-setup` (ops/test-setup.sh) to restart the real server and open the two-seat test for the user.

## Design System
Read DESIGN.md before visual or UI work: it defines the fonts, colors, spacing, and
aesthetic direction. Ask the user before departing from it. When reviewing or QA-ing
UI, flag code that doesn't match DESIGN.md.
