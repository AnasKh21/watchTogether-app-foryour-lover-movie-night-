# Our Cinema

A private watch-together cinema for two people: films from this laptop, played in sync on both phones, with both faces live on a camera call.
It runs on the owner's laptop and stays inside the tailnet (Tailscale); there is no cloud and no sign-up.

## Start

- `npm start` runs the server in this window (first time on a new laptop: `ops/setup.sh`). `npm run restart` starts it in its own tab with the latest code.
- `/test-setup` (in Claude Code) restarts the real server and opens the two-seat test.
- `make check` runs the typechecks (server, and `web/lib` through `tsconfig.web.json`) and the unit tests; `npm run e2e` runs the two-seat browser tests.

## Where things are

- [ops/runbook.md](ops/runbook.md): setup, everyday commands, troubleshooting, and the [route table](ops/runbook.md#routes) (the real one is `server/routes.ts`).
- [DESIGN.md](DESIGN.md): the design system (written in v1 Step 0; until then the sketch in `design/`).
- [docs/plans/v1-spec.md](docs/plans/v1-spec.md): the v1 build spec, the one source for what gets built next.
- `server/` the Node server (TypeScript, run with tsx), `shared/` the message types both sides use, `web/lib/` the shared client modules (socket, clock, player, call), `spike/` the test benches that use them.
