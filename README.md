# notes-app

Handwritten notes on a tablet, typed notes on a laptop, same topics, synced over Wi-Fi.

- Architecture: [docs/architecture.md](docs/architecture.md)
- Test plan: [docs/TEST_PLAN.md](docs/TEST_PLAN.md)
- Tablet measurements to fill in: [docs/DEVICE.md](docs/DEVICE.md)

## Run it on the laptop
```bash
npm install
npm run start                 # builds the web app and starts the sync server on port 8787
npm run pair -- laptop        # prints a token for the laptop browser
npm run pair -- tablet        # prints a token for the tablet
```
Open `http://localhost:8787` on the laptop, then **Settings**: the address is already filled in, paste the laptop token.
On the tablet, open Settings and enter `http://<laptop-ip>:8787` (the server prints its addresses) and the tablet token.
Data lives in `./data`. Back that folder up.

## Rules the app follows
- The tablet writes ink. The laptop only views it.
- Each device types only in its own text block per topic, so syncing never conflicts.
- Sync runs on open, every minute, when Wi-Fi returns, and a few seconds after a change. If the laptop is not reachable it stops quietly and keeps the queue.

## Development
`npm test` runs all tests, `npm run typecheck` checks types, `npm run measure` prints synthetic ink page sizes, `npm run harness` serves the tablet latency harness.
