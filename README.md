# Bund Rung

A four-seat partnership card game with an authoritative TypeScript engine, React client, Socket.IO multiplayer/voice transport, and offline AI experiments. Bund Rung is the supported game; the other portal variants are previews.

## Run locally

Use Node.js 22.20+ on the 22.x line, or Node.js 24.12+ (`.nvmrc` selects the current 22.x CI runtime). Install the locked dependencies and start both development processes:

```sh
npm ci
npm run dev
```

Open `http://localhost:5173`. The game server listens on port 3001. Use `?room=your-room-name` for separate rooms. The first seated human is the room host; only the host can add bots, reorder teams, start a toss or reset a finished match. Other players retain their own legal game actions.

The browser stores an opaque seat token per room before the first join request. That request is idempotent even if its acknowledgment is lost. Refreshing/reconnecting reclaims the seat, including its private hand. A disconnected player's seat is reserved for two minutes, during which gameplay pauses. After expiry the abandoned player is removed and the room returns to the lobby. A second window cannot take over an already connected seat with the same token. Clearing browser storage loses the ability to reclaim a reserved seat; an explicit fresh join remains available after expiry.

## Build and host

```sh
npm run build
npm start
```

The server serves the built `dist/` client and `/api/health` on the same origin. `tsx` is a runtime dependency, so production installations can omit development packages **after** building the client. Terminate with SIGINT/SIGTERM to flush snapshots and close bot workers.

| Configuration | Default | Purpose |
|---|---|---|
| `PORT` | `3001` | HTTP and Socket.IO port |
| `VITE_SERVER_URL` | Same origin in production; port 3001 in development | Optional client endpoint, supplied at Vite build time |
| `GAME_STATE_PATH` | `.game-state/rooms.json` | Private, atomically replaced server snapshots |
| `BOT_DECISION_POLICY` | `corrected-search` | Server-controlled policy; experimental V2 is opt-in |
| `LIVE_LEARNING_ENABLED` | Disabled | Explicit research opt-in for per-room legacy neural training |
| `BUNDRUNG_PYTHON` | Project `.venv`, then `python` | Optional offline training interpreter |

Keep the snapshot directory on persistent storage outside `dist/`, with access restricted to the server account. It contains referee state and hashed seat tokens and must never be served or committed. The application rejects snapshot locations inside the frontend directory. Use a single server instance for a given store; sharing a snapshot file between processes is unsupported. A multi-instance deployment needs a coordinated room/session adapter before scaling horizontally.

`createGameServer(options)` in `server/server.ts` is import-safe and supports explicit reconnect/idle timeouts, connection/room/event limits, a test-only in-memory store (`snapshotPath:null`), bot pool size and hard decision deadlines. Live card search runs in a bounded worker pool receiving only public state, the acting player's private state and legal actions. Results are applied only if the room revision is still current. Failures/deadlines use a logged legal fallback; experimental offline evaluation rejects degraded teacher decisions instead. This preserves responsive socket handling without promoting an unvalidated model.

The private snapshot store restores complete hands, deck/toss state, votes and scorecards after restart. Corrupt or incompatible snapshots fail startup instead of silently resetting a match. Health reports a degraded status if snapshot writes fail. Back up this server-owned directory with the same privacy controls as the running game.

## Verification

```sh
npm run check
npm run test:python
```

`check` runs AI/script type checks, all unit/integration tests, and the production build. Tests use bounded workers and explicit time budgets rather than relying on an unconstrained parallel run. Filesystem safety tests exercise directory junctions and file hard-link aliases on Windows and actual symlinks on Linux; they do not need Windows developer privileges. CI covers both platforms and executes an actual small training/export run.

Browser smoke tests use the production build and an isolated fixture server. They do not touch saved games or expert data. Install the test browser once, then run the browser suite:

```sh
npx playwright install chromium
npm run build
npm run test:e2e
```

The suite covers join feedback, full-room failure, reconnect/seat recovery, recovery from a lost initial join acknowledgment, and legal keyboard card play in desktop and mobile Chromium. Rule/simulation parity, privacy, face-down responses, authorization, restart recovery, and worker timeout behavior have focused automated tests.

## Offline AI training

Install **CPython 3.12** and create a project-local environment. Windows:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --only-binary=:all: -r scripts/requirements-v3.txt
```

Linux/macOS:

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install --only-binary=:all: -r scripts/requirements-v3.txt
```

The npm training/test commands prefer this environment automatically. This avoids accidentally using a newer system interpreter without compatible NumPy wheels. `BUNDRUNG_PYTHON` can select another prepared interpreter. No global Python packages or GPU framework are required.

V3 research has a corrected 629-feature schema, legal masks, synthetic V2 supervision, trained linear/MLP checkpoints, and paired gameplay reports. The historical 519-feature data and original checkpoints remain separate. The latest published MLP improved teacher agreement but did not demonstrate stronger gameplay; it is not the live default.

New dataset runs bind their generator, teacher implementation and full configuration to immutable source fingerprints. Resume verifies the earlier shard hashes; old mutable-format datasets can still be inspected but cannot be silently resumed as new runs. Use a new output directory for a changed teacher/schema. An optional separately versioned public-context extension supports feature ablations without changing 629-feature artifacts.

Start with the small teacher diagnostic and reproducibility tests before generating a larger corpus:

```sh
npm run v3:teacher:study -- --seed 24022000 --deals 6 --positions 3 --repeats 4 --pairs 6 --output server/ai/models/experiments/v3/new-teacher-study.json
npm run v3:partnership:data -- --seed 24024000 --deals 3,3,3 --teacher weak8 --context689 --output server/ai/models/experiments/v3/new-context-data
npm run v3:partnership:train -- --dataset server/ai/models/experiments/v3/new-context-data --output server/ai/models/experiments/v3/new-context-fit --epochs 3
```

The context flag is opt-in; omit it for the unchanged 629-input control. The new audit evidence in `benchmarks/ai-audit-2026-12/` includes an executed teacher study and matched 629/689 smoke training. The small samples establish pipeline operation, not improved playing strength. Evaluate the actual live incumbent, label stability across independent search random seeds, action-value/visit separation and matched-runtime strength. Frozen evaluation seeds are not tuning data. A stronger teacher or model must earn promotion through fresh paired team outcomes and latency checks.

Existing experiment details: [first training](docs/AI_V3_FIRST_TRAINING.md), [partnership training](docs/AI_V3_PARTNERSHIP_TRAINING.md), and [V2 evaluation](docs/AI_V2_EVALUATION.md). Expert review remains an optional separate workflow; private records in `.expert-review/` are never required for synthetic training and must not be committed.
