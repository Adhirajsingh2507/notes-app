<div align="center">

# notes-app

**Handwrite on your tablet. Type on your laptop. One set of notes.**

Local-first note taking that syncs over your own Wi-Fi, with an optional [Obsidian](https://obsidian.md) vault.

[Features](#features) · [Quick start](#quick-start) · [Tablet](#tablet-app) · [Obsidian](#obsidian-vault) · [Backup](#backup-and-restore) · [Development](#development)

</div>

---

## Features

- ✍️ **Ink on the tablet**, viewable on the laptop.
- ⌨️ **Markdown on the laptop**, with a live preview. The tablet shows it read-only.
- 🗂️ **Inbox and Main** folders, with drag and drop.
- 📎 **Images and PDFs** attached to any topic. Draw on PDF pages with the tablet.
- 🔄 **Offline-friendly sync.** Changes queue until the laptop is reachable.
- 🪨 **Obsidian support.** Edit the same note files in either app.
- 🔒 **No cloud service.** The server runs on your own laptop.

## How it works

```text
  Tablet app  <──── Wi-Fi ────>  Laptop server  <────>  Laptop web app
                                       ^
                                       │
                                       v
                             Obsidian vault (optional)
```

The laptop runs a small server that stores everything in SQLite and serves the web app. The tablet runs the same app as an Android APK.

## Quick start

**Requirements:** Node.js 22.13 or newer.

```bash
git clone https://github.com/Adhirajsingh2507/notes-app.git
cd notes-app
npm install
npm run start                 # build the web app and start the server on port 8787
```

In a second terminal, create a token for your laptop browser:

```bash
npm run pair -- laptop
```

Open <http://localhost:8787>, go to **Settings** and paste the token.

| Variable    | Default | Purpose                        |
| ----------- | ------- | ------------------------------ |
| `PORT`      | `8787`  | Server port                    |
| `DATA_DIR`  | `data`  | Database and attachments       |
| `VAULT_DIR` | not set | Folder to share with Obsidian  |

`npm run pair` reads `DATA_DIR` too, so set it the same way for both commands.

## Tablet app

**Requirements:** Android SDK (`ANDROID_HOME`, default `~/Android/Sdk`) and JDK 21.

```bash
npm run android -- 192.168.1.20     # your laptop's address on the Wi-Fi
```

1. Install `android/app/build/outputs/apk/debug/app-debug.apk` with `adb install -r`, or copy it to the tablet.
2. Run `npm run pair -- tablet` on the laptop.
3. On the tablet, open **Settings** and enter `http://<laptop-ip>:8787` and the token.

> [!NOTE]
> Android blocks plain HTTP, so each build allows it **only** for the address you give. Reserve a fixed address for your laptop in your router, or rebuild when it changes.

## Obsidian vault

```bash
VAULT_DIR=~/Documents/NotesVault npm run start
```

In Obsidian, choose **Open folder as vault** and pick that folder. Each topic's laptop text becomes a Markdown file in `Inbox/` or `Main/`.

- Edit, rename or move notes in either app. Handwriting stays attached.
- Deleting a note in Obsidian removes it from the app too.
- If both sides change a note before syncing, the file is kept and the app's text is saved as a **conflict** copy.
- Changes made in Obsidian arrive at the next sync, usually within a minute.
- Handwriting and tablet-typed text stay in the app. They are not written to the vault.

Keep the `id:` line at the top of each note. It links the file to its handwriting.

## Backup and restore

```bash
npm run backup -- /path/to/backup/notes     # safe while the server runs, keeps 7 database snapshots
npm run restore -- /path/to/backup/notes    # stop the server first; --force replaces existing data
```

After a restore, each device re-sends whatever the backup was missing. Schedule the backup with cron or a systemd timer. The vault folder itself is not included.

## Security

The server listens on your local network and requires a device token for every data request. Traffic is plain HTTP, so use it only on a network you trust, and never expose the port to the internet.

## Development

| Command             | What it does                     |
| ------------------- | -------------------------------- |
| `npm test`          | Run the test suite               |
| `npm run typecheck` | Check types                      |
| `npm run measure`   | Print synthetic ink page sizes   |
| `npm run harness`   | Serve the tablet latency harness |

**Docs:** [Architecture](docs/architecture.md) · [Test plan](docs/TEST_PLAN.md) · [Soak checklist](docs/SOAK.md) · [Device measurements](docs/DEVICE.md)

## Contributing

Issues and pull requests are welcome. Please run `npm test` and `npm run typecheck` before opening a pull request.

## License

[MIT](LICENSE)
