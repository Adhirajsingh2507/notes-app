<div align="center">

# NIBORA

**Every thought leaves a mark.**

Dictate with [OpenWhispr](https://github.com/OpenWhispr/openwhispr), let Claude organise it, and read it on your laptop, in [Obsidian](https://obsidian.md) and on your tablet.

[Voice to notes](#voice-to-notes) · [Quick start](#quick-start) · [Tablet](#tablet-app) · [Obsidian](#obsidian-vault) · [Privacy](#privacy-and-security) · [Development](#development)

</div>

---

## Voice to notes

```text
   🎙️ You speak
        │
        v
   OpenWhispr  (speech to text)
        │
        v
   Local bridge ──────> Claude Haiku ──> clean text typed where your cursor is
        │
        v   in the background
   Claude Sonnet ──> structured note + slide deck
        │
        v
   Inbox ──> laptop app · Obsidian · tablet
```

Every dictation of 8 words or more becomes a note with:

- **What you said**, organised under headings.
- **Added by AI**, a clearly marked part with extra depth.
- **A slide deck**, as a PDF and as `---` separated slides for Obsidian.
- **Your original words**, kept in a hidden comment.

Drag it from **Inbox** to **Main** once you have read it.

### Set it up

**Requirements:** OpenWhispr, the [Claude Code](https://claude.com/claude-code) CLI (signed in), Google Chrome and Python 3.

1. Start the notes server with [Quick start](#quick-start).
2. Give the dictation bridge its own token:

   ```bash
   mkdir -p ~/.local/share/dictation-notes
   (umask 077; npm run --silent pair -- laptop dictation > ~/.local/share/dictation-notes/token)
   ```

3. Start the bridge and leave it running:

   ```bash
   python3 dictation/haiku-shim.py
   ```

4. In OpenWhispr, set text cleanup to **Self-Hosted** with the URL `http://127.0.0.1:8788/v1`.
5. Dictate a few sentences, then press **Sync now** in the app after a short wait.

| Setting       | Where                       | Default                              |
| ------------- | --------------------------- | ------------------------------------ |
| `NOTE_SERVER` | environment variable        | `http://127.0.0.1:8787`              |
| `NOTE_HOME`   | environment variable        | `~/.local/share/dictation-notes`     |
| `MIN_WORDS`   | `dictation/note_maker.py`   | `8`                                  |
| `RULE`        | `dictation/haiku-shim.py`   | Cleanup for Hindi, Bangla and English |

Dictations wait on disk until the server is reachable. One that fails three times is kept as a `.failed` file.

## The notes app

- ✍️ **Ink on the tablet**, viewable on the laptop.
- ⌨️ **Markdown on the laptop**, with a live preview. The tablet shows it read-only.
- 📎 **Images and PDFs** on any topic. Draw on PDF pages with the tablet.
- 🔄 **Offline-friendly sync** over your own Wi-Fi.
- 🪨 **Obsidian support.** Edit the same note files in either app.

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

Tablet handwriting has not yet been validated on real hardware; see [docs/DEVICE.md](docs/DEVICE.md).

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

## Privacy and security

Notes are stored on your own devices. **Dictation is not fully local:** the text of every dictation is sent to Anthropic through the Claude CLI and counts against your usage. OpenWhispr may also send audio to a cloud service, depending on its settings. Do not dictate passwords or other secrets.

The notes server listens on your local network and requires a device token for every data request. It stores only a hash of each token. Never expose the port to the internet.

### Devices

```bash
npm run devices            # list paired devices and when each was last used
npm run revoke -- <id>     # remove access, effective immediately
```

To replace a token, revoke the device and pair it again. Set `DATA_DIR` the same way as for the server.

### HTTPS

Plain HTTP lets anyone on the same network read your token and notes. To encrypt:

```bash
npm run cert -- 192.168.1.20                                  # your laptop's address
npm run start                                                 # restarts with HTTPS
npm run android -- 192.168.1.20 --ca data/tls/ca.pem          # rebuild and reinstall the tablet app
```

- On the tablet, change the address in **Settings** to `https://...`. Sync first, so nothing is waiting.
- In the laptop browser, import `data/tls/ca.pem` as a trusted authority, then open the `https://` address and enter your token again.
- For the dictation bridge, set `NOTE_SERVER=https://127.0.0.1:8787` and `NOTE_CA=/path/to/data/tls/ca.pem`.
- Run `npm run cert` again if the address changes, or after 825 days, then rebuild the app.

The dictation bridge listens on `127.0.0.1` only, but has no token, so any program on your computer can use it.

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
