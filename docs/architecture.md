# Notes App Architecture (tablet ink + laptop typing)

Sizing is for the **high case**: about 400 pages/month, 30 pictures/month, 10 image-heavy PDFs/month, about 225 MB/month, about 2.7 GB/year. All sizes are estimates, not measurements. Phase 0 replaces them with real numbers.

## 1. System overview

```mermaid
flowchart LR
  subgraph TAB["TABLET (Android APK, Capacitor)"]
    direction TB
    TUI["Web app: React + TS"]
    INK["Ink engine<br/>Canvas + perfect-freehand"]
    TED["TipTap<br/>tablet text block"]
    VIEW["Viewer<br/>pdf.js + images"]
    SC["Sync client + queue"]
    TDB[("Local SQLite<br/>all ink + text<br/>attachment cache")]
    TUI --> INK
    TUI --> TED
    TUI --> VIEW
    INK --> TDB
    TED --> TDB
    VIEW --> TDB
    TDB <--> SC
  end

  subgraph LAP["LAPTOP (Ubuntu)"]
    direction TB
    SRV["Sync server<br/>Node + REST API"]
    LDB[("SQLite<br/>topics, pages, text,<br/>change log")]
    ATT[("Attachment store<br/>files by content hash")]
    BK["Nightly backup job"]
    BUI["Browser UI<br/>same web app"]
    LED["TipTap<br/>laptop text block"]
    RO["Read-only ink view"]
    SRV --> LDB
    SRV --> ATT
    LDB --> BK
    ATT --> BK
    SRV --> BUI
    BUI --> LED
    BUI --> RO
  end

  SC <-->|"same Wi-Fi, HTTP + token<br/>push, then pull since cursor"| SRV
  BK --> DISK[("Backup disk")]
```

## 2. Data model

```mermaid
erDiagram
  TOPIC ||--o{ INK_PAGE : has
  TOPIC ||--|{ TEXT_BLOCK : has
  ATTACHMENT ||--o{ PDF_OVERLAY : annotated_by
  TOPIC ||--o{ ATTACHMENT_REF : links
  ATTACHMENT ||--o{ ATTACHMENT_REF : linked_from

  TOPIC {
    string id PK
    string title
    datetime updated_at
    bool deleted
  }
  INK_PAGE {
    string id PK
    string topic_id FK
    int page_order
    blob strokes
    string hash
    int version
  }
  TEXT_BLOCK {
    string id PK
    string topic_id FK
    string owner
    json content
    int version
  }
  ATTACHMENT {
    string hash PK
    string kind
    string name
    int size
  }
  PDF_OVERLAY {
    string id PK
    string attachment_hash FK
    int page_no
    blob strokes
  }
  ATTACHMENT_REF {
    string topic_id FK
    string attachment_hash FK
  }
  CHANGE_LOG {
    int seq PK
    string entity
    string entity_id
    string op
  }
```

Notes: `strokes` is zstd-compressed, delta-encoded points. `owner` is `laptop` or `tablet`. `kind` is `image` or `pdf`. `CHANGE_LOG.seq` is an increasing number that exists only on the laptop.

## 3. Who writes what (conflict-free)

```mermaid
flowchart LR
  T["Tablet"] -->|"only writer"| P["Ink pages<br/>PDF overlays"]
  T -->|"only writer"| TB["Tablet text block"]
  L["Laptop"] -->|"only writer"| LB["Laptop text block"]
  T -->|"imports, then immutable"| A["Attachments by hash"]
  L -->|"imports, then immutable"| A
```

## 4. Sync sequence

```mermaid
sequenceDiagram
  participant T as Tablet
  participant L as Laptop server

  T->>L: Find laptop (manual IP, mDNS later)
  T->>L: Authenticate (pairing token)
  alt Laptop reachable
    T->>L: Push ink pages
    T->>L: Push text block
    T->>L: Push images and small files
    T->>L: Push large PDFs (resumable chunks)
    L-->>T: Acknowledge each batch
    T->>L: Pull changes since last seq
    L-->>T: Laptop text edits, new attachments, new seq
    T->>T: Save new cursor after the batch succeeds
  else Wi-Fi lost or laptop unreachable
    T->>T: Stop quietly, keep queue
    Note over T: Retry on reconnect, app open, or manual button
  end
```

## 5. Build phases

```mermaid
flowchart TD
  P0["0. Ground truth<br/>page size + pen latency"] --> G0{"Gate: page under 150 KB<br/>latency OK?"}
  G0 -->|no| N["Switch ink view to native Kotlin"]
  N --> P1
  G0 -->|yes| P1["1. Foundation<br/>data model + storage"]
  P1 --> P2["2. Ink<br/>pen, eraser, undo, cache"]
  P2 --> P3["3. Typed part<br/>TipTap, one owner per block"]
  P3 --> P4["4. Attachments<br/>images, PDF viewer, overlays"]
  P4 --> P5["5. Sync<br/>cursor, queue, resumable"]
  P5 --> P6["6. Laptop view<br/>editor + read-only ink"]
  P6 --> P7["7. APK + backup<br/>restore test"]
  P7 --> P8["8. Soak<br/>2 weeks real use"]
```

## 6. Components

| Component | Where | Job |
|---|---|---|
| Ink engine | Tablet | Canvas with Pointer Events and `perfect-freehand`, offscreen cache for finished strokes, live layer for the current stroke |
| Text editor | Both | TipTap. Each topic has a laptop-owned block and a tablet-owned block |
| Viewer | Both | pdf.js renders one PDF page at a time. Images are pre-compressed. Ink overlays use page coordinates |
| Local store | Tablet | SQLite with all ink, text and metadata, plus an attachment cache |
| Sync client | Tablet | Queue of local changes, pulls changes since last cursor, resumable uploads |
| Sync server | Laptop | Node with SQLite. Stamps every change with an increasing number |
| Attachment store | Laptop | Files stored by content hash, so duplicates are stored once |
| Backup job | Laptop | Nightly copy of the database and attachments to another disk |

## 7. Ownership rules
- Ink pages and PDF overlays: tablet is the only writer.
- Laptop text block: laptop is the only writer.
- Tablet text block: tablet is the only writer.
- Attachments are immutable and keyed by hash.

## 8. Ink storage format
- Points quantized to int16 for x and y, 1 byte of pressure, delta-encoded, zstd per page.
- One timestamp per stroke, not per point.
- Strokes simplified on pen-up. Erase marks a stroke deleted; the page is rewritten on save.
- Blank pages are not saved.
- Thumbnails are generated per device and never synced.

## 9. Sync rules
1. Tablet finds the laptop (manual IP first, mDNS later) and authenticates with a pairing token.
2. Push in priority order: ink pages, text blocks, small attachments and pictures, large PDFs in resumable chunks.
3. Pull everything after the tablet's last cursor `seq`.
4. Save the new cursor only after a batch succeeds, so a repeated sync is safe.
5. When Wi-Fi drops or the laptop is unreachable, stop quietly and retry on reconnect, app open, or a manual button.
6. Away from home the app works fully offline and uploads on the next same-Wi-Fi connection.

## 10. Attachments
- Images: WebP, long edge 1600 px, EXIF stripped, compressed once on import.
- PDFs: stored once by hash. Handwriting on a PDF is a separate overlay per page.
- Both devices hold everything for now (about 2.7 GB/year in the high case).

## 11. Performance rules
- Render only strokes in the viewport.
- Keep the open page and its neighbours in memory; release the rest.
- Cap device pixel ratio at 2.
- Use a `desynchronized` canvas where supported, with a fallback.
- Batch sync work to save battery.

## 12. Security
- Tablet pairs once with a token shown on the laptop; every request carries it.
- Android blocks plain HTTP by default, so the Capacitor config must allow cleartext to the laptop, or use a self-signed certificate.
- The server binds to the LAN only and is never exposed to the internet.

## 13. Backup
- Nightly job copies the SQLite file and attachment folder to another disk.
- The change numbers must survive a restore. A restore test is a gate in Phase 7.

## 14. Stack

| Layer | Choice |
|---|---|
| UI | React + TypeScript + Vite |
| Ink | Canvas + `perfect-freehand` |
| Text | TipTap |
| PDF | pdf.js |
| Local DB | SQLite (tablet and laptop) |
| Server | Node |
| Android | Capacitor |
| Compression | zstd (ink), WebP (images) |

## 15. Budgets (high case)

| Target | Limit |
|---|---|
| Ink page, compressed | 150 KB or less |
| Memory with a PDF open | under about 400 MB |
| Nightly sync of one day | under 1 minute on Wi-Fi |
| Cold start to last-open page | under 3 s |
| Tablet storage after 3 years | about 8 GB |

## 16. Not included
CRDTs, delta sync of strokes, chunk dedupe, cloud relay or remote access, multi-user, handwriting-to-text, audio and video, eviction of old attachments from the tablet.

## 17. Open items
- Tablet RAM, free storage and stylus support are unknown.
- Laptop topic layout (side by side or tabs) is undecided.
- Pen latency in a WebView is the biggest risk. If Phase 0 fails it, the ink view becomes native Kotlin and the rest stays the same.
