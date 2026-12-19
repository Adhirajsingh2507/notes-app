# NIBORA architecture

This describes what the code does today. Sizing figures are estimates until the [soak test](SOAK.md) replaces them.

## 1. System overview

```mermaid
flowchart LR
  subgraph TAB["Tablet (Android APK, Capacitor)"]
    TUI["Web app: TypeScript, no UI framework"]
    TDB[("IndexedDB")]
    TUI <--> TDB
  end
  subgraph LAP["Laptop"]
    SRV["Server: Node, built-in http/https and SQLite"]
    LDB[("notes.db + att/")]
    BUI["Browser: the same web app"]
    BDB[("IndexedDB")]
    VAULT[("Obsidian vault<br/>.md files, optional")]
    BRIDGE["Dictation bridge (Python)"]
    SRV <--> LDB
    BUI <--> BDB
    BUI <-->|sync| SRV
    SRV <--> VAULT
    BRIDGE -->|publishes notes| SRV
  end
  TDB <-->|"Wi-Fi, device token<br/>HTTP, or HTTPS with a local CA"| SRV
```

The tablet and the laptop browser run one web app. The role comes from the user agent (Android is the tablet), and the server takes it from the device token, never from the request body.

## 2. Data

| Record | Key | Writer | Notes |
| --- | --- | --- | --- |
| Topic | random id | any | title, folder (`inbox` or `main`), soft delete |
| Ink page | random id | tablet | compressed strokes, version |
| Tablet text block | `topic:tablet` | tablet | TipTap JSON |
| Laptop text block | `topic:laptop` | laptop or Obsidian | Markdown |
| Attachment | SHA-256 of the file | any | image or PDF, never changes |
| Attachment link | `topic:hash` | any | |
| PDF overlay | `hash:page` | tablet | ink on a PDF page |

The server keeps a `change_log` with an increasing `seq`, a random `epoch`, and a `devices` table.

## 3. Sync

A client syncs on open, every minute, when the network returns, and 3 s after a local change.

1. `GET /hello`. A new epoch means the server was restored: reset the cursor and mark everything this device may write as unsent.
2. Push topics, ink, overlays, text, attachment links, then files (small ones first, large ones in resumable 4 MB chunks).
3. `GET /changes?since=<cursor>`. The cursor moves only after a batch is applied.
4. Download missing files and check their hashes.

An older or repeated push changes nothing, so retries are safe. If the laptop is unreachable, the queue stays on the device.

## 4. Obsidian vault

With `VAULT_DIR` set, each topic's laptop text is a `.md` file under `Inbox/` or `Main/`, tied to its topic by `id:` in the frontmatter. The server rereads the vault on every request. A push carries `base`, the text the edit started from; if the file has changed since, the file is kept and the pushed text becomes a second "conflict" note.

## 5. Dictation

`dictation/haiku-shim.py` serves an OpenAI-compatible endpoint on `127.0.0.1` for OpenWhispr. It cleans text with Claude Haiku and saves a copy to a queue on disk. `note_maker.py` turns each queued item into a note and a slide PDF with Claude Sonnet, then publishes it to Inbox. Dictated text therefore leaves the laptop.

## 6. Ink and attachments

- Points are quantized to 1/4 page unit, delta-encoded, with 1 byte of pressure, simplified (tolerance 0.5) and zlib-compressed per page.
- Finished strokes are drawn once to an offscreen canvas. A frame draws that plus the live stroke. Device pixel ratio is capped at 2.
- Images are re-encoded as WebP with a long edge of 1600 px, which drops EXIF.
- PDFs are rendered one page at a time with pdf.js.

## 7. Security

- Every data route needs a bearer token. The server stores only its SHA-256, records when it was last used, and can revoke it.
- Plain HTTP is the default, for a network you trust. `npm run cert` enables HTTPS with a local certificate authority whose private key is deleted right after signing. The certificate lasts 825 days.
- The Android app allows plain HTTP, or trusts the local CA, only for the laptop's address.
- The server listens on all interfaces and must not be exposed to the internet.
- The dictation bridge has no token and listens on localhost only.
- Notes are not encrypted on disk.

## 8. Backup

`npm run backup` snapshots the database (the last 7 are kept) and copies new attachments. It does not copy the vault folder or the HTTPS certificate.

## 9. Open items

- **Pen latency and long-session reliability on a real tablet are unmeasured.** See [DEVICE.md](DEVICE.md). If latency fails, the plan is a native ink view.
- Pairing means copying a token by hand. There are no one-time pairing codes and tokens do not expire.
- Estimate (high case): about 225 MB a month. Both devices keep everything.
