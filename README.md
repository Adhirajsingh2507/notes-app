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

## Build the tablet app (APK)
```bash
npm run android -- 192.168.1.20      # your laptop's address on the Wi-Fi
```
The debug APK is `android/app/build/outputs/apk/debug/app-debug.apk`. Install it with `adb install -r` or copy it to the tablet.
Android blocks plain HTTP, so the build allows it **only** for the address you give. If the laptop's address changes, rebuild.
Give the laptop a fixed address in your router (a DHCP reservation) so this stays valid. Needs the Android SDK (`ANDROID_HOME`, default `~/Android/Sdk`) and JDK 21.

## Backup and restore
```bash
npm run backup -- /path/to/backup-disk/notes     # safe while the server runs, keeps the last 7 database snapshots
npm run restore -- /path/to/backup-disk/notes    # server stopped; add --force to replace an existing data folder
```
After a restore each device notices the laptop changed, re-sends anything the backup was missing, and re-reads everything. Nothing the tablet still has is lost. Run the backup on a schedule (for example a nightly cron job).

## Rules the app follows
- The tablet writes ink. The laptop only views it.
- Each device types only in its own text block per topic, so syncing never conflicts.
- Sync runs on open, every minute, when Wi-Fi returns, and a few seconds after a change. If the laptop is not reachable it stops quietly and keeps the queue.

## Development
`npm test` runs all tests, `npm run typecheck` checks types, `npm run measure` prints synthetic ink page sizes, `npm run harness` serves the tablet latency harness.
